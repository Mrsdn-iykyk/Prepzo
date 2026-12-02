import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeActivityTotals,
  computeFocusElapsedSeconds,
  computeTaskCountdown,
  formatCountdownClock,
  formatStudyMinutesLabel,
} from './timerUtils';

test('computeFocusElapsedSeconds subtracts accumulated pause and freezes while paused', () => {
  const startedAtIso = '2026-12-01T10:00:00.000Z';
  const pausedAtIso = '2026-12-01T10:15:00.000Z'; // 15m elapsed before pause

  // Even 30 minutes later, paused timer remains frozen at 15m (900s)
  const frozenSec = computeFocusElapsedSeconds({
    startedAtIso,
    pausedAtIso,
    pausedSeconds: 0,
    nowMs: Date.parse('2026-12-01T10:45:00.000Z'),
  });
  assert.equal(frozenSec, 900);

  // Resumed with 120s previously paused, checked at 10:42:00 (42m wall time - 2m pause = 40m = 2400s)
  const resumedSec = computeFocusElapsedSeconds({
    startedAtIso,
    pausedAtIso: null,
    pausedSeconds: 120,
    nowMs: Date.parse('2026-12-01T10:42:00.000Z'),
  });
  assert.equal(resumedSec, 2400);
});

test('computeActivityTotals combines completed tasks and completed focus sprints cleanly', () => {
  const summary = computeActivityTotals({
    tasks: [
      { status: 'done', actualMinutes: 30, plannedMinutes: 30 },
      { status: 'planned', actualMinutes: 0, plannedMinutes: 45 },
      { status: 'partly_done', actualMinutes: 20, plannedMinutes: 45 },
    ],
    focusHistory: [
      { status: 'completed', actualMinutes: 40 },
      { status: 'aborted', actualMinutes: 5 },
      { status: 'active', actualMinutes: 0 },
    ],
  });

  assert.equal(summary.taskMinutes, 50);
  assert.equal(summary.focusMinutes, 40);
  assert.equal(summary.totalMinutes, 90);
  assert.equal(summary.completedTaskBlocks, 2);
  assert.equal(summary.completedFocusSessions, 1);
  assert.equal(summary.totalBlocks, 3);
});

test('formatters and task countdown handle edge bounds', () => {
  assert.equal(formatStudyMinutesLabel(0), '0m');
  assert.equal(formatStudyMinutesLabel(40), '40m');
  assert.equal(formatStudyMinutesLabel(60), '1h');
  assert.equal(formatStudyMinutesLabel(105), '1h 45m');
  assert.equal(formatCountdownClock(3665), '01:01:05');

  const cd = computeTaskCountdown({ plannedMinutes: 30, elapsedSeconds: 600, priorActualMinutes: 10 });
  assert.equal(cd.remainingSeconds, 600);
  assert.equal(cd.formattedRemaining, '10:00');
  assert.equal(cd.percentComplete, 67);
});
