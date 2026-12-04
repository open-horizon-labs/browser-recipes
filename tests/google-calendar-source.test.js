import assert from 'node:assert/strict';
import test from 'node:test';
import {addGoogleCalendarSources} from '../extension/google-calendar-source.js';

const encode = text => Buffer.from(text).toString('base64url');

test('calendar provenance follows each chip ID, even for the same title and calendar name', () => {
  const personal = 'personal@example.test';
  const family = 'family@group.calendar.google.com';
  const events = [family, personal].map(id => ({
    text: 'Busy',
    attributes: {'data-eventid': encode('same-event-key ' + id)},
  }));
  const calendars = [personal, family].map(id => ({
    text: 'Home', attributes: {'data-id': encode(id)},
  }));
  assert.deepEqual(addGoogleCalendarSources(events, calendars), [
    {...events[0], calendarId: family, calendarName:'Home'},
    {...events[1], calendarId: personal, calendarName:'Home'},
  ]);
});

test('unrecognized chips and missing sidebar names do not inherit the primary calendar', () => {
  const unknown = {text:'Busy', attributes:{'data-eventid':'destination-1'}};
  const shared = {text:'Busy', attributes:{'data-eventid':encode('event shared@example.test')}};
  assert.deepEqual(addGoogleCalendarSources([unknown, shared]), [
    {...unknown, calendarId:null, calendarName:null},
    {...shared, calendarId:'shared@example.test', calendarName:null},
  ]);
});

test('short Google calendar IDs are expanded only with a matching sidebar calendar', () => {
  const rows = ['family@g','personal@m','missing@g'].map(id => ({
    text:'Busy', attributes:{'data-eventid':encode('event-key ' + id)},
  }));
  const calendars = [
    {text:'Family', attributes:{'data-id':encode('family@group.calendar.google.com')}},
    {text:'Personal', attributes:{'data-id':encode('personal@gmail.com')}},
  ];
  assert.deepEqual(addGoogleCalendarSources(rows, calendars).map(({calendarId,calendarName}) =>
    [calendarId,calendarName]), [
    ['family@group.calendar.google.com','Family'], ['personal@gmail.com','Personal'], [null,null],
  ]);
});
