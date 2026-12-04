// Google Calendar's week view encodes an event key and its calendar ID in the chip.
// Sidebar calendar rows encode the calendar ID by itself.
function decode(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    return new TextDecoder('utf-8', {fatal:true}).decode(bytes);
  } catch {
    return null;
  }
}

const calendarDomains = {m:'gmail.com',g:'group.calendar.google.com'};

export function addGoogleCalendarSources(events, calendars = []) {
  const names = new Map();
  for (const row of calendars) {
    const id = decode(row.attributes?.['data-id']);
    if (!id || !row.text) continue;
    names.set(id, names.has(id) && names.get(id) !== row.text ? null : row.text);
  }
  return events.map(event => {
    const decoded = decode(event.attributes?.['data-eventid']);
    const id = decoded?.match(/^\S+ ([^\s\x00-\x1f\x7f]+)$/u)?.[1] ?? null;
    const alias = id?.match(/^([^@]+)@([a-z])$/);
    let calendarId = id;
    if (alias && !names.has(id)) {
      const domain = calendarDomains[alias[2]];
      const expanded = domain && alias[1] + '@' + domain;
      calendarId = names.has(expanded) ? expanded : null;
    }
    return {...event, calendarId, calendarName: names.get(calendarId) ?? null};
  });
}
