const photoCycles = new Map();
const cursors = new Map();

export function nextPhotoPath(paths, rotationMode = 'random', key) {
  if (rotationMode === 'random') return paths[Math.floor(Math.random() * paths.length)];
  const ordered = paths.toSorted((left, right) => left.localeCompare(right));
  if (rotationMode === 'alpha_reverse') ordered.reverse();
  const previous = cursors.get(key) ?? 0;
  const index = previous < ordered.length ? previous : 0;
  cursors.set(key, index + 1);
  return ordered[index];
}

export function photoOrientation({ width, height, orientation }) {
  if (!(width > 0 && height > 0)) return undefined;
  const order = orientation >= 5 && orientation <= 8 ? height - width : width - height;
  return order === 0 ? 'square' : order > 0 ? 'landscape' : 'portrait';
}

function randomize(images) {
  for (let index = images.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [images[index], images[other]] = [images[other], images[index]];
  }
}

async function findPhoto(paths, getOrientation, orientation, exclude) {
  for (const file of paths) {
    if (file === exclude) continue;
    const shape = await getOrientation(file);
    if (shape && (!orientation || shape === orientation)) return { file, shape };
  }
  return undefined;
}

function shownPhotos(location, rotationMode, selection, instanceKey) {
  if (rotationMode === 'random') return new Set();
  const key = JSON.stringify([instanceKey, selection.screenId]);
  const signature = JSON.stringify([location, rotationMode, selection.mode, selection.orientation]);
  const previous = photoCycles.get(key);
  if (previous?.signature === signature) return previous.shown;
  const shown = new Set();
  photoCycles.set(key, { signature, shown });
  return shown;
}

export async function selectPhotoPaths(paths, { location, rotationMode = 'random', selection, instanceKey, getOrientation }) {
  const images = paths.toSorted((left, right) => left.localeCompare(right));
  if (rotationMode === 'alpha_reverse') images.reverse();
  if (rotationMode === 'random') randomize(images);
  const shown = shownPhotos(location, rotationMode, selection, instanceKey);
  const remaining = images.filter(file => !shown.has(file));
  const previous = images.filter(file => shown.has(file));
  const required = selection.mode === 'match_screen' ? selection.orientation : undefined;
  let first = await findPhoto(remaining, getOrientation, required);
  if (!first && previous.length) {
    first = await findPhoto(previous, getOrientation, required);
    shown.clear();
  }
  if (!first) return { paths: [] };

  const selected = [first.file];
  shown.add(first.file);
  if (selection.mode !== 'smart' || first.shape === selection.orientation) return { paths: selected };

  if (selection.orientation !== 'square') {
    const second = await findPhoto(remaining, getOrientation, first.shape, first.file) ??
      await findPhoto(previous, getOrientation, first.shape, first.file);
    if (second) {
      shown.add(second.file);
      selected.push(second.file);
      return { paths: selected };
    }
  }
  return { paths: selected, fit: 'contain' };
}
