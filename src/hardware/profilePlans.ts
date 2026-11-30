import path from 'node:path';
import { z } from 'zod';
import { getBoard } from './boards.js';
import { APP_DIR, CONFIG_DIR } from '../storage/paths.js';
import { loadCustomProfiles, profileId, profileSchema, profileVersion, type CustomProfile } from './customProfiles.js';

const hostDirectory = z.string().trim().min(1).max(512).refine(value =>
  !value.includes(':') && [...value].every(character => character >= ' ' && character !== '\x7f'),
  'Use a Linux directory path without colons or control characters.',
);

export const wiringPlanInput = z.strictObject({
  template: z.string().max(64),
  id: profileId,
  name: z.string().trim().min(1).max(120),
  pins: profileSchema.shape.pins,
  profilesDir: hostDirectory,
  buildsDir: hostDirectory,
});

function installedProfiles() {
  return loadCustomProfiles(path.join(CONFIG_DIR, 'hardware'));
}

export function wiringTemplates(installed = installedProfiles()) {
  const bundled = loadCustomProfiles(path.join(APP_DIR, 'hardware-templates'));
  return [
    ...bundled.map(profile => ({ id: 'bundled:' + profile.name, profile })),
    ...installed.map(profile => ({ id: 'installed:' + profile.name, profile })),
  ].filter(({ profile }) => profile.source && Object.keys(profile.manifest.pins).length > 0);
}

function shellQuote(value: string) {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function buildCommand(profile: CustomProfile, source: Buffer, profilesDir: string, buildsDir: string) {
  const driver = source.toString('base64').match(/.{1,76}/g)!.join('\n');
  const output = profile.name + '/' + profile.version;
  return [
    '(',
    'set -eu',
    'umask 022',
    'profiles=' + shellQuote(profilesDir),
    'builds=' + shellQuote(buildsDir),
    'mkdir -p -- "$profiles" "$builds"',
    'profiles=$(cd -- "$profiles" && pwd -P)',
    'builds=$(cd -- "$builds" && pwd -P)',
    'case "$profiles$builds" in *:*) echo "Docker bind paths cannot contain colons." >&2; exit 1;; esac',
    'test "$profiles" != "$builds" || { echo "Use separate profile and build directories." >&2; exit 1; }',
    'name=' + shellQuote(profile.name),
    'target="$profiles/$name"',
    'stage=$(mktemp -d "$profiles/.inkstack-XXXXXXXX")',
    "trap 'rm -rf -- \"$stage\"' EXIT",
    'chmod 755 "$stage"',
    'mkdir -- "$stage/$name"',
    'cat > "$stage/$name/profile.json" <<\'INKSTACK_PROFILE\'',
    JSON.stringify(profile.manifest, null, 2),
    'INKSTACK_PROFILE',
    'base64 -d > "$stage/$name/driver.cpp" <<\'INKSTACK_DRIVER\'',
    driver,
    'INKSTACK_DRIVER',
    'same_profile() {',
    '  test -d "$target" && test ! -L "$target" &&',
    '  test -f "$target/profile.json" && test ! -L "$target/profile.json" &&',
    '  test -f "$target/driver.cpp" && test ! -L "$target/driver.cpp" &&',
    '  cmp -s "$stage/$name/profile.json" "$target/profile.json" &&',
    '  cmp -s "$stage/$name/driver.cpp" "$target/driver.cpp"',
    '}',
    'if test -e "$target" || test -L "$target"; then',
    '  same_profile || { echo "That profile directory already exists. Choose a different profile ID." >&2; exit 1; }',
    'fi',
    'builder=$(docker build --quiet --target firmware-builder .)',
    'docker run --rm --init --network none --read-only --cap-drop ALL \\',
    '  --security-opt no-new-privileges:true --pids-limit 128 --memory 2g \\',
    '  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1200m \\',
    '  -v "$stage:/profiles:ro" -v "$builds:/builds" "$builder" "$name"',
    'test -s "$builds/' + output + '/application.bin" || {',
    '  echo "The builder must match the running Inkstack revision." >&2; exit 1;',
    '}',
    'if ! same_profile; then',
    '  if ! mv -T --no-clobber -- "$stage/$name" "$target" || test -d "$stage/$name"; then',
    '    same_profile || { echo "Could not install the profile. Check permissions and whether that ID is already in use." >&2; exit 1; }',
    '  fi',
    'fi',
    'printf \'Firmware ready. Return to Inkstack and check for the build.\\n\'',
    ')',
  ].join('\n');
}

export function createBuildPlan(input: z.infer<typeof wiringPlanInput>) {
  const installed = installedProfiles();
  const template = wiringTemplates(installed).find(candidate => candidate.id === input.template)?.profile;
  if (!template?.source) return { error: 'That wiring template is no longer available.' };
  const keys = Object.keys(template.manifest.pins);
  const pins = input.pins;
  if (keys.length !== Object.keys(pins).length || keys.some(key => !Object.hasOwn(pins, key))) {
    return { error: 'Enter a GPIO for each signal expected by the selected driver.' };
  }

  const parsed = profileSchema.safeParse({
    ...template.manifest,
    screen: { ...template.manifest.screen, id: input.id, name: input.name },
    pins: Object.fromEntries(keys.map(key => [key, pins[key]])),
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const manifest = parsed.data;
  const version = profileVersion(manifest, template.source);
  if (installed.some(profile => (
    profile.name === input.id || (
      profile.manifest.board.id === manifest.board.id && profile.manifest.screen.id === input.id
    )
  ) && (profile.name !== input.id || profile.version !== version))) {
    return { error: 'That profile ID is already in use. Choose a different ID for this wiring.' };
  }

  if (getBoard(manifest.board.id)?.screens.some(screen => screen.id === input.id && screen.flash.version !== version)) {
    return { error: 'That panel ID is already in use. Choose a different ID for this wiring.' };
  }

  const profile = { name: input.id, manifest, source: template.source, version };
  return {
    boardId: manifest.board.id,
    panelId: manifest.screen.id,
    version,
    command: buildCommand(profile, template.source, input.profilesDir, input.buildsDir),
  };
}
