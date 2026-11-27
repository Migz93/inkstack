export const calendarFeedColours = [
  'red', 'orange', 'yellow', 'green', 'sky-blue', 'blue', 'purple', 'black',
] as const;
const automaticColours = ['red', 'blue', 'green'] as const;
export type CalendarFeedColour = typeof calendarFeedColours[number];

export const calendarFeedColourValues: Record<CalendarFeedColour, string> = {
  red: '#ff0000',
  orange: '#ff8000',
  yellow: '#ffff00',
  green: '#00ff00',
  'sky-blue': '#00a0ff',
  blue: '#0000ff',
  purple: '#a000a0',
  black: '#000000',
};

export function resolveCalendarFeedColour(id: string, selected: CalendarFeedColour | null): CalendarFeedColour {
  if (selected) return selected;

  // Keep the original automatic palette so existing sources retain their colour.
  const index = Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return automaticColours[index % automaticColours.length];
}
