// Meta del mes: a qué ritmo vas y a dónde llegas si sigues igual. Sin base de datos: se prueba en los tests.
export type GoalDay = { date: string; revenue: number };
export type GoalPlan = {
  goal: number; sold: number; percent: number; daysInMonth: number; daysElapsed: number; daysLeft: number;
  pacePerDay: number; neededPerDay: number; projected: number; onTrack: boolean;
  series: Array<{ date: string; day: number; actual: number | null; ideal: number }>;
};

export function goalPlan(goal: number, days: GoalDay[], month: { first: string; days: number }, today: string): GoalPlan {
  const byDate = new Map(days.map((d) => [d.date, d.revenue]));
  const todayDay = today.slice(0, 7) === month.first.slice(0, 7) ? Number(today.slice(8, 10)) : today > month.first ? month.days : 0;
  let running = 0;
  const series = Array.from({ length: month.days }, (_, i) => {
    const day = i + 1;
    const date = `${month.first.slice(0, 8)}${String(day).padStart(2, "0")}`;
    if (day <= todayDay) running += byDate.get(date) ?? 0;
    return { date, day, actual: day <= todayDay ? Math.round(running * 100) / 100 : null, ideal: Math.round((goal * day / month.days) * 100) / 100 };
  });
  const sold = running;
  const daysElapsed = todayDay;
  const daysLeft = Math.max(0, month.days - daysElapsed);
  const pacePerDay = daysElapsed ? sold / daysElapsed : 0;
  const projected = pacePerDay * month.days;
  const neededPerDay = daysLeft ? Math.max(0, goal - sold) / daysLeft : 0;
  return { goal, sold, percent: goal ? sold / goal : 0, daysInMonth: month.days, daysElapsed, daysLeft, pacePerDay, neededPerDay, projected,
    onTrack: projected >= goal, series };
}
