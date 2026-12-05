'use strict';

// The daily schedules of the server's background fetches (Settings → Connection):
// the saved movie, series and channel lists (vod/VodRefresher), the title
// details from TMDB / AniList (vod/MetaEnricher) and VOD Home's New Episodes
// check (vod/home/NewEpisodes). Each runs once a day, or not
// at all, at a time of day in the server's own time zone.

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

// lists: time null = whenever a day has passed since the last pass (how it ran before it could be scheduled).
const DEFAULTS = {
  lists: { enabled: true, time: null },
  details: { enabled: true, time: '00:00' },
  newEpisodes: { enabled: true, time: null },   // VOD Home's New Episodes check: like the lists
};

const validTime = (t) => typeof t === 'string' && TIME.test(t);

function one(input, fallback, { timeRequired }) {
  if (input === undefined || input === null) return { ...fallback };
  const enabled = input.enabled === undefined ? fallback.enabled : !!input.enabled;
  let time = input.time === undefined ? fallback.time : input.time;
  if (time === '') time = null;                      // cleared: no set time
  if (time === null && !timeRequired) return { enabled, time: null };
  if (!validTime(time)) throw new Error('A time of day such as 03:30 (24-hour)');
  return { enabled, time };
}

/** What a request asks for, over the current schedule. Throws for a time that is not HH:MM. */
function normalizeSchedule(input, current = DEFAULTS) {
  return {
    lists: one(input?.lists, current.lists, { timeRequired: false }),
    details: one(input?.details, current.details, { timeRequired: true }),
    newEpisodes: one(input?.newEpisodes, current.newEpisodes ?? DEFAULTS.newEpisodes, { timeRequired: false }),
  };
}

/** The saved schedule, with anything missing or invalid replaced by its default. */
function scheduleOf(saved) {
  try { return normalizeSchedule(saved?.schedule, DEFAULTS); } catch { return { lists: { ...DEFAULTS.lists }, details: { ...DEFAULTS.details }, newEpisodes: { ...DEFAULTS.newEpisodes } }; }
}

function at(now, time, dayOffset) {
  const [h, m] = time.split(':').map(Number);
  const d = new Date(now);
  d.setDate(d.getDate() + dayOffset);
  return d.setHours(h, m, 0, 0);
}

/** The most recent time of day (HH:MM, local) at or before now. */
function lastOccurrence(now, time) {
  const today = at(now, time, 0);
  return today <= now ? today : at(now, time, -1);
}

/** The next time of day (HH:MM, local) after now. */
function nextOccurrence(now, time) {
  const today = at(now, time, 0);
  return today > now ? today : at(now, time, 1);
}

module.exports = { DEFAULTS, normalizeSchedule, scheduleOf, lastOccurrence, nextOccurrence };
