import { mountWidgetRoutes } from './runtime.js';
import { renderSavedWorkout } from './widgets/savedWorkout.js';
import { renderWorkoutPlans } from './widgets/workoutPlans.js';
import { renderWorkoutSession } from './widgets/workoutSession.js';

function routeWorkoutSession(container, result, host, onTransition) {
  if (result?.finished_at && !result?.draft_conflict) {
    return renderSavedWorkout(container, result, host, onTransition);
  }
  return renderWorkoutSession(container, result, host, onTransition);
}

const ROUTES = {
  'workout-template': renderWorkoutPlans,
  'workout-plans': renderWorkoutPlans,
  'workout-session': routeWorkoutSession,
};

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  mountWidgetRoutes(ROUTES, { capabilities: { tools: { listChanged: true } } });
}
