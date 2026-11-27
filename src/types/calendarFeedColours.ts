export const calendarFeedColours = ['red', 'blue', 'green'] as const;
export type CalendarFeedColour = typeof calendarFeedColours[number];

export const calendarFeedColourValues: Record<CalendarFeedColour, string> = {
  red: '#ff0000',
  blue: '#0000ff',
  green: '#00ff00',
};

export function resolveCalendarFeedColour(id: string, selected: CalendarFeedColour | null): CalendarFeedColour {
  if (selected) return selected;

  // Automatic colours follow the source ID when screen assignments change.
  const index = Array.from(id).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  return calendarFeedColours[index % calendarFeedColours.length];
}
