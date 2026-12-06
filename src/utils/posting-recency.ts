export const MAX_POSTING_AGE_DAYS = 14;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function isPostingDateRecent(
  postingDate: string | undefined,
  now: Date = new Date(),
): boolean {
  if (!postingDate || !/^\d{4}-\d{2}-\d{2}$/.test(postingDate)) return false;

  const [year, month, day] = postingDate.split("-").map(Number);
  const postingTime = Date.UTC(year, month - 1, day);
  const currentTime = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  const parsedDate = new Date(postingTime);
  if (parsedDate.toISOString().slice(0, 10) !== postingDate) return false;

  const ageInDays = (currentTime - postingTime) / MS_PER_DAY;
  return ageInDays >= 0 && ageInDays <= MAX_POSTING_AGE_DAYS;
}
