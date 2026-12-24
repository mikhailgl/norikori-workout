import { el, nudgeDownIntoView, preserveScroll } from '../dom.js';
import { compareDrafts, inferExerciseKind, mergeWorkoutDraft } from '../workoutLogic.js';

export { compareDrafts, inferExerciseKind, mergeWorkoutDraft };

export const EXERCISE_TYPE_META = {
  strength: { label: 'Strength', cols: ['Reps', 'Weight (kg)'] },
  timed: { label: 'Timed', cols: ['Time (s)', 'Weight (kg)'] },
  cardio: { label: 'Cardio', cols: ['Time (s)', 'Dist (m)'] },
  bodyweight: { label: 'Bodyweight', cols: ['Reps'] },
};

const MEASUREMENT_FIELDS = ['reps', 'weight', 'duration_seconds', 'distance_meters'];

const KIND_ALLOWED_FIELDS = {
  strength: new Set(['reps', 'weight']),
  timed: new Set(['duration_seconds', 'weight']),
  cardio: new Set(['duration_seconds', 'distance_meters']),
  bodyweight: new Set(['reps']),
};

const KIND_INPUT_SPECS = {
  strength: [
    { field: 'reps', placeholder: '—', label: 'reps', min: 0, max: 100, step: 1 },
    { field: 'weight', placeholder: '—', label: 'weight kg', min: 0, step: 0.5 },
  ],
  timed: [
    { field: 'duration_seconds', placeholder: 'sec', label: 'seconds', min: 0, step: 1 },
    { field: 'weight', placeholder: 'BW', label: 'weight kg', min: 0, step: 0.5 },
  ],
  cardio: [
    { field: 'duration_seconds', placeholder: 'sec', label: 'seconds', min: 0, step: 1 },
    { field: 'distance_meters', placeholder: 'm', label: 'distance meters', min: 0, step: 1 },
  ],
  bodyweight: [
    { field: 'reps', placeholder: 'reps', label: 'reps', min: 0, max: 100, step: 1 },
  ],
};

const EXERCISE_KINDS = new Set(Object.keys(EXERCISE_TYPE_META));

/**
 * Generate a UUID v4 string (using Web Crypto when available).
 */
export function makeUuid() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Parse a numeric measurement as finite non-negative or `null`.
 */
export function toFiniteNonNegative(val, { integer = false, max = null } = {}) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  const normalized = integer ? Math.round(num) : num;
  if (max !== null && normalized > max) return max;
  return normalized;
}

/**
 * Render numeric measurement `<input>` elements for a set matching `kind`.
 */
export function buildKindSetInputs(kind, set, setIndex, { exId = '', onFieldInput }) {
  const specs = KIND_INPUT_SPECS[kind] || KIND_INPUT_SPECS.strength;
  return specs.map((spec) =>
    el('input', {
      type: 'number',
      min: spec.min,
      max: spec.max,
      step: spec.step,
      className: 'nk-input nk-input-compact',
      value: set[spec.field] ?? '',
      placeholder: spec.placeholder,
      'aria-label': `Set ${setIndex + 1} ${spec.label}`,
      dataset: exId ? { setField: spec.field, exId, setIdx: setIndex } : { setField: spec.field, setIdx: setIndex },
      onInput: (e) => {
        const nextVal = e.target.value === '' ? null : Number(e.target.value);
        onFieldInput(spec.field, nextVal);
      },
    }),
  );
}

/**
 * Render the 4 exercise-kind `<option>` elements inside a `<select>`.
 */
export function buildExerciseKindSelect(kind, onChange, extraAttrs = {}) {
  return el(
    'select',
    { className: 'nk-input nk-select-sm', value: kind, 'aria-label': 'Exercise type', ...extraAttrs, onChange },
    ...Object.entries(EXERCISE_TYPE_META).map(([value, meta]) => el('option', { value }, meta.label)),
  );
}

function clearIrrelevantFieldsForKind(set, kind) {
  const allowed = KIND_ALLOWED_FIELDS[kind];
  if (!allowed) return;
  for (const field of MEASUREMENT_FIELDS) {
    if (!allowed.has(field)) set[field] = null;
  }
}

function normalizeSetForKind(rawSet, kind) {
  const detailRaw = rawSet?.detail != null ? String(rawSet.detail).trim() : '';
  const normalized = {
    reps: toFiniteNonNegative(rawSet?.reps, { integer: true, max: 100 }),
    weight: toFiniteNonNegative(rawSet?.weight),
    duration_seconds: toFiniteNonNegative(rawSet?.duration_seconds),
    distance_meters: toFiniteNonNegative(rawSet?.distance_meters),
    detail: detailRaw ? detailRaw.slice(0, 100) : null,
    done: Boolean(rawSet?.done ?? rawSet?.completed ?? false),
  };
  clearIrrelevantFieldsForKind(normalized, kind);
  return normalized;
}

/**
 * Serialize an active or edited workout session into the strict
 * `WorkoutSessionPayload` schema (`extra="forbid"`), stripping UI-only fields.
 */
export function serializeWorkoutSession(session) {
  const descRaw = session?.description != null ? String(session.description).trim() : '';
  return {
    title: String(session?.title ?? '').trim().slice(0, 120),
    description: descRaw ? descRaw.slice(0, 500) : null,
    exercises: (Array.isArray(session?.exercises) ? session.exercises : []).map((ex) => {
      const kind = EXERCISE_KINDS.has(ex?.kind) ? ex.kind : null;
      return {
        id: ex?.id || makeUuid(),
        name: String(ex?.name ?? '').trim().slice(0, 120),
        kind,
        sets: (Array.isArray(ex?.sets) ? ex.sets : []).map((s) => normalizeSetForKind(s, kind)),
      };
    }),
  };
}

/**
 * Reorder exercises immutably by direction (`top` | `up` | `down` | `bottom`)
 * or by target exercise ID (for drag-and-drop).
 */
export function reorderExercises(list, id, dirOrTargetId) {
  if (!Array.isArray(list)) return [];
  const from = list.findIndex((ex) => ex?.id === id);
  if (from < 0) return [...list];

  let to = from;
  if (dirOrTargetId === 'top') to = 0;
  else if (dirOrTargetId === 'bottom') to = list.length - 1;
  else if (dirOrTargetId === 'up') to = Math.max(0, from - 1);
  else if (dirOrTargetId === 'down') to = Math.min(list.length - 1, from + 1);
  else {
    const targetIdx = list.findIndex((ex) => ex?.id === dirOrTargetId);
    if (targetIdx < 0 || targetIdx === from) return [...list];
    to = targetIdx;
  }

  if (to === from) return [...list];
  const copy = [...list];
  const [moved] = copy.splice(from, 1);
  copy.splice(to, 0, moved);
  return copy;
}

/**
 * Format remaining rest seconds as `M:SS`, clamping negative/invalid values to `0:00`.
 */
export function formatRestTimer(seconds) {
  const total = Number.isFinite(Number(seconds)) ? Math.max(0, Math.floor(Number(seconds))) : 0;
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function isSessionSyncable(serialized) {
  if (!serialized.title || serialized.exercises.length > 20) {
    return false;
  }
  return serialized.exercises.every((ex) => ex.name && ex.sets.length >= 1 && ex.sets.length <= 20);
}

function cloneSession(session) {
  return {
    title: session?.title ?? '',
    description: session?.description ?? null,
    exercises: (session?.exercises || []).map((ex) => ({
      id: ex.id || makeUuid(),
      name: ex.name ?? '',
      kind: EXERCISE_KINDS.has(ex.kind) ? ex.kind : null,
      sets: (ex.sets || []).map((s) => ({
        reps: s.reps ?? null,
        weight: s.weight ?? null,
        duration_seconds: s.duration_seconds ?? null,
        distance_meters: s.distance_meters ?? null,
        detail: s.detail ?? null,
        done: Boolean(s.done ?? s.completed ?? false),
        _showNote: Boolean(s._showNote || s.detail),
      })),
    })),
  };
}

function getSessionStats(session, startedAt) {
  let totalSets = 0;
  let doneSets = 0;
  for (const ex of session?.exercises || []) {
    for (const s of ex.sets || []) {
      totalSets += 1;
      if (s.done) doneSets += 1;
    }
  }
  const pct = totalSets ? Math.round((doneSets / totalSets) * 100) : 0;
  const startedMs = startedAt ? Date.parse(startedAt) : NaN;
  const elapsedMin = Number.isFinite(startedMs) ? Math.max(1, Math.round((Date.now() - startedMs) / 60000)) : 1;
  return { totalSets, doneSets, pct, elapsedMin };
}

function makeDefaultSetForKind(kind, prevSet = {}) {
  const base = {
    reps: null,
    weight: null,
    duration_seconds: null,
    distance_meters: null,
    detail: null,
    done: false,
    _showNote: false,
  };
  if (kind === 'strength') {
    base.reps = prevSet.reps ?? 8;
    base.weight = prevSet.weight ?? null;
  } else if (kind === 'timed') {
    base.duration_seconds = prevSet.duration_seconds ?? 40;
    base.weight = prevSet.weight ?? null;
  } else if (kind === 'cardio') {
    base.duration_seconds = prevSet.duration_seconds ?? 120;
    base.distance_meters = prevSet.distance_meters ?? null;
  } else if (kind === 'bodyweight') {
    base.reps = prevSet.reps ?? 10;
  }
  return base;
}

/**
 * Render the Active Workout widget (inline scrollable list),
 * including draft-conflict resolution, 650ms debounced sync, and polling-free live/focus refresh.
 */
export function renderWorkoutSession(container, result, host, onTransition) {
  let stopped = false;
  let syncTimer = null;
  let restInterval = null;
  let flashTimer = null;
  let unsubMode = () => {};
  let unsubTap = () => {};
  let unsubToolResult = () => {};
  let unsubRefreshTool = () => {};
  let unsubHighlightTool = () => {};
  let unsubVisibility = () => {};

  const cleanup = () => {
    stopped = true;
    clearTimeout(syncTimer);
    clearInterval(restInterval);
    clearTimeout(flashTimer);
    unsubMode();
    unsubTap();
    unsubToolResult();
    unsubRefreshTool();
    unsubHighlightTool();
    unsubVisibility();
  };

  const transition = (nextResult) => {
    if (typeof onTransition === 'function') {
      onTransition(nextResult);
    } else {
      cleanup();
      renderWorkoutSession(container, nextResult, host);
    }
  };

  if (result?.draft_conflict) {
    const { existing, requested_plan: requested } = result.draft_conflict;
    let busy = false;
    let errorMsg = '';

    const renderConflict = () => {
      if (stopped) return;
      unsubTap();
      const isFs = host.getDisplayMode() === 'fullscreen';
      const existingTitle = existing?.payload?.title || 'Active workout';
      const planTitle = requested?.name || 'selected plan';

      const body = el(
        'div',
        { className: 'nk-banner nk-banner-warning nk-stack-sm' },
        el('div', { className: 'nk-strong' }, `Unfinished workout in progress: "${existingTitle}"`),
        el(
          'p',
          { className: 'nk-text-xs', style: 'margin:0;' },
          `Start "${planTitle}" cleanly (discarding the unfinished draft) or resume your previous workout?`,
        ),
        errorMsg ? el('p', { className: 'nk-text-xs', style: 'margin:0; color:var(--negative);' }, errorMsg) : null,
        el(
          'div',
          { className: 'nk-row nk-wrap', dataset: { noFs: '' } },
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-primary',
              disabled: busy,
              onClick: async () => {
                if (busy) return;
                busy = true;
                errorMsg = '';
                renderConflict();
                try {
                  const started = await host.call('start_workout_plan', {
                    plan_id: requested.id,
                    replace_existing: true,
                  });
                  if (!stopped) transition(started);
                } catch (err) {
                  busy = false;
                  errorMsg = err?.message || 'Could not start plan. Try again.';
                  renderConflict();
                }
              },
            },
            busy ? 'Starting…' : `Discard old & start "${planTitle}"`,
          ),
          el(
            'button',
            { type: 'button', className: 'nk-btn', disabled: busy, onClick: () => transition(existing) },
            `Resume "${existingTitle}"`,
          ),
        ),
      );

      const card = isFs
        ? el(
            'section',
            { className: 'nk-card nk-card-fs nk-fs-shell', dataset: { pillar: 'fitness' } },
            el(
              'header',
              { className: 'nk-fs-header' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'nk-btn nk-btn-ghost nk-btn-icon',
                  'aria-label': 'Exit expanded view',
                  onClick: () => host.exitFullscreen(),
                },
                '‹',
              ),
              el('h2', { className: 'nk-fs-title nk-flex-1' }, 'Active Workout Conflict'),
            ),
            el('div', { className: 'nk-fs-main', dataset: { scrollKey: 'fs-main' } }, el('div', { className: 'nk-fs-content' }, body)),
          )
        : el(
            'section',
            { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } },
            el('div', { className: 'nk-card-header' }, el('span', { className: 'nk-pill nk-pill-fitness' }, 'Active Workout')),
            el('div', { className: 'nk-pad' }, body),
          );

      if (!isFs) unsubTap = host.bindTapToFullscreen(card);
      preserveScroll(container, () => container.replaceChildren(card));
    };

    unsubMode = host.onDisplayModeChange(() => renderConflict());
    renderConflict();
    return cleanup;
  }

  const draftId = result?.record_id;
  const startedAt = result?.started_at;
  let revision = result?.revision ?? 0;
  let baseSession = cloneSession(result?.payload);
  let localSession = cloneSession(result?.payload);

  const cachedState = host.getWidgetState?.();
  if (
    draftId &&
    cachedState?.recordId === draftId &&
    cachedState?.workout?.revision === revision &&
    cachedState?.workout?.session &&
    !compareDrafts(serializeWorkoutSession(cachedState.workout.session), serializeWorkoutSession(baseSession))
  ) {
    localSession = cloneSession(cachedState.workout.session);
  }

  let syncState = 'synced';
  let syncBusy = false;
  let inFlightSync = null;
  let saving = false;
  let statusError = '';
  let closedState = null;
  let finishedRecord = null;
  let confirmCloseOpen = false;
  let conflictDraft = null;
  let swapExerciseId = null;
  let restTimerSec = null;
  let exerciseFlashId = null;
  let highlightedSetKey = null;
  let activeTargetKey = null;
  let lastFocusRefreshAt = 0;
  let refreshBusy = false;
  let dragExId = null;
  let lastPointerTarget = null;

  const persistWidgetWorkout = () => {
    if (!draftId) return;
    host.setWidgetState?.({
      recordId: draftId,
      workout: { revision, session: serializeWorkoutSession(localSession) },
    });
  };

  const updateSyncBadgesInPlace = () => {
    const syncing = syncState === 'syncing';
    const pillClass = syncState === 'synced' ? 'nk-pill nk-pill-saved' : 'nk-pill nk-pill-draft';
    for (const node of container.querySelectorAll('[data-sync-pill]')) {
      node.className = pillClass;
      const mode = node.dataset.syncPill;
      if (syncing) node.textContent = 'Syncing…';
      else if (syncState === 'invalid') node.textContent = mode === 'compact' ? 'Name req.' : 'Add exercise name to sync';
      else if (syncState === 'error') node.textContent = mode === 'compact' ? 'Offline' : 'Sync paused · edits kept';
      else if (syncState === 'conflict') node.textContent = 'Conflict';
      else node.textContent = mode === 'compact' ? `rev ${revision}` : `Synced · rev ${revision}`;
    }
  };

  const updateProgressInPlace = () => {
    const { totalSets, doneSets, pct, elapsedMin } = getSessionStats(localSession, startedAt);
    for (const fill of container.querySelectorAll('.nk-progress-fill')) {
      fill.style.width = `${pct}%`;
    }
    for (const summary of container.querySelectorAll('[data-progress-summary]')) {
      summary.textContent =
        summary.dataset.progressSummary === 'compact'
          ? `${doneSets}/${totalSets} sets · ${elapsedMin}m`
          : `${doneSets} of ${totalSets} sets (${pct}%) · ${localSession.exercises.length} exercises · ${elapsedMin} min`;
    }
    for (const finishBtn of container.querySelectorAll('[data-finish-label]')) {
      finishBtn.textContent =
        finishBtn.dataset.finishLabel === 'compact' ? 'Finish' : `Finish workout (${doneSets}/${totalSets})`;
    }
  };

  const updateRestTextInPlace = () => {
    for (const node of container.querySelectorAll('[data-rest-timer-text]')) {
      node.textContent = `Rest ${formatRestTimer(restTimerSec)}`;
    }
  };

  const clearRestTimerInPlace = () => {
    restTimerSec = null;
    clearInterval(restInterval);
    restInterval = null;
    for (const bar of container.querySelectorAll('.nk-rest-bar')) {
      if (typeof bar.remove === 'function') bar.remove();
      else bar.parentNode?.removeChild?.(bar);
    }
  };

  const stopAllTimers = () => {
    clearTimeout(syncTimer);
    clearInterval(restInterval);
    syncTimer = null;
    restInterval = null;
  };

  const announceActiveTarget = (ex, setIndex) => {
    if (!draftId || !ex?.id) return;
    const key = `${draftId}:${ex.id}:${setIndex}`;
    if (activeTargetKey === key) return;
    activeTargetKey = key;
    const targetSet = ex.sets?.[setIndex];
    void host.pushModelContext?.(
      `Active workout target: exercise "${ex.name || 'Untitled'}" (exercise_id=${ex.id}), set #${setIndex + 1} (set_index=${setIndex}, draft_id=${draftId}, revision=${revision}).`,
      {
        draft_id: draftId,
        revision,
        exercise_id: ex.id,
        exercise_name: ex.name || null,
        set_index: setIndex,
        set: targetSet
          ? {
              reps: targetSet.reps ?? null,
              weight: targetSet.weight ?? null,
              duration_seconds: targetSet.duration_seconds ?? null,
              distance_meters: targetSet.distance_meters ?? null,
              done: Boolean(targetSet.done),
            }
          : null,
      },
    );
  };

  const startRestTimer = (seconds = 90) => {
    clearInterval(restInterval);
    restTimerSec = seconds;
    restInterval = setInterval(() => {
      if (stopped || restTimerSec == null) {
        clearInterval(restInterval);
        restInterval = null;
        return;
      }
      restTimerSec -= 1;
      if (restTimerSec <= 0) {
        clearRestTimerInPlace();
        return;
      }
      updateRestTextInPlace();
    }, 1000);
  };

  const acceptRemoteDraft = (latestDraft) => {
    if (!latestDraft) return;
    if (latestDraft.finished_at) {
      stopAllTimers();
      statusError = '';
      conflictDraft = null;
      transition(latestDraft);
      return;
    }
    if (typeof latestDraft.revision === 'number' && latestDraft.revision <= revision) {
      return;
    }

    const serializedLocal = serializeWorkoutSession(localSession);
    const serializedRemote = serializeWorkoutSession(latestDraft.payload);
    const merged = mergeWorkoutDraft(serializeWorkoutSession(baseSession), serializedLocal, serializedRemote);

    if (merged.status === 'accept') {
      baseSession = cloneSession(latestDraft.payload);
      localSession = cloneSession(latestDraft.payload);
      revision = latestDraft.revision;
      conflictDraft = null;
      statusError = '';
      syncState = 'synced';
      persistWidgetWorkout();
      renderView();
    } else if (merged.status === 'merged') {
      baseSession = cloneSession(latestDraft.payload);
      localSession = cloneSession(merged.session);
      revision = latestDraft.revision;
      conflictDraft = null;
      statusError = '';
      persistWidgetWorkout();
      renderView();
      scheduleSync();
    } else {
      conflictDraft = latestDraft;
      syncState = 'conflict';
      renderView();
    }
  };

  async function syncNow() {
    if (stopped || closedState || conflictDraft || !draftId) return;
    if (inFlightSync) {
      scheduleSync();
      return inFlightSync;
    }
    const serialized = serializeWorkoutSession(localSession);
    if (!isSessionSyncable(serialized)) {
      syncState = 'invalid';
      updateSyncBadgesInPlace();
      return;
    }

    clearTimeout(syncTimer);
    syncTimer = null;
    syncBusy = true;
    syncState = 'syncing';
    updateSyncBadgesInPlace();

    const syncPromise = (async () => {
      try {
        const response = await host.call('sync_workout_draft', {
          draft_id: draftId,
          revision,
          session: serialized,
        });
        if (stopped || closedState) return;
        if (response.conflict) {
          acceptRemoteDraft(response.draft);
        } else {
          if (typeof response.draft?.revision === 'number' && response.draft.revision < revision) {
            return;
          }
          baseSession = cloneSession(response.draft.payload);
          revision = response.draft.revision;
          syncState = 'synced';
          if (statusError) {
            statusError = '';
            persistWidgetWorkout();
            renderView();
          } else {
            persistWidgetWorkout();
            updateSyncBadgesInPlace();
          }
        }
      } catch {
        if (!stopped && !closedState) {
          syncState = 'error';
          updateSyncBadgesInPlace();
        }
      } finally {
        syncBusy = false;
        if (inFlightSync === syncPromise) {
          inFlightSync = null;
        }
        if (
          !stopped &&
          !closedState &&
          !conflictDraft &&
          !compareDrafts(serializeWorkoutSession(localSession), serialized)
        ) {
          scheduleSync();
        }
      }
    })();

    inFlightSync = syncPromise;
    await syncPromise;
  }

  function scheduleSync() {
    if (stopped || closedState || conflictDraft) return;
    clearTimeout(syncTimer);
    syncState = 'syncing';
    updateSyncBadgesInPlace();
    syncTimer = setTimeout(() => void syncNow(), 650);
  }

  async function refreshDraftFromServer({ force = false } = {}) {
    if (stopped || closedState || !draftId || refreshBusy || syncBusy || conflictDraft) {
      return null;
    }
    const now = Date.now();
    if (!force && now - lastFocusRefreshAt < 1500) {
      return null;
    }
    if (
      !force &&
      typeof document !== 'undefined' &&
      document.activeElement &&
      typeof container.contains === 'function' &&
      container.contains(document.activeElement) &&
      document.activeElement.matches?.('input, textarea, select')
    ) {
      return null;
    }
    lastFocusRefreshAt = now;
    refreshBusy = true;
    try {
      const latest = await host.call('get_workout_draft', { draft_id: draftId });
      if (stopped || closedState) return null;
      if (latest && (latest.finished_at || (typeof latest.revision === 'number' && latest.revision > revision))) {
        acceptRemoteDraft(latest);
      }
      return latest;
    } catch {
      return null;
    } finally {
      refreshBusy = false;
    }
  }

  const setupLiveSyncBridges = () => {
    if (!draftId) return;

    unsubToolResult = host.onToolResult?.((payload) => {
      if (stopped || closedState) return;
      const candidate = payload?.draft ?? payload;
      if (candidate?.widget === 'workout-session' && (!candidate.record_id || candidate.record_id === draftId)) {
        acceptRemoteDraft(candidate);
      }
    }) || (() => {});

    unsubRefreshTool = host.registerTool?.(
      'refresh_workout_card',
      {
        title: 'Refresh open workout card',
        description: 'Refresh the currently open NoriKori workout card in place after a chat edit without opening a new card.',
        inputSchema: {
          type: 'object',
          properties: {
            draft_id: { type: 'string' },
            exercise_id: { type: 'string' },
            set_index: { type: 'integer', minimum: 0 },
          },
        },
      },
      async (args = {}) => {
        if (args.draft_id && args.draft_id !== draftId) {
          return { content: [{ type: 'text', text: 'Open card is showing a different workout draft.' }], isError: true };
        }
        await refreshDraftFromServer({ force: true });
        if (args.exercise_id && typeof args.set_index === 'number') {
          highlightedSetKey = `${args.exercise_id}:${args.set_index}`;
          renderView();
        }
        return {
          content: [{ type: 'text', text: `Workout card refreshed to rev ${revision}.` }],
          structuredContent: { draft_id: draftId, revision, refreshed: true },
        };
      },
    ) || (() => {});

    unsubHighlightTool = host.registerTool?.(
      'highlight_workout_set',
      {
        title: 'Highlight workout set',
        description: 'Highlight a specific exercise set row inside the open workout card.',
        inputSchema: {
          type: 'object',
          properties: {
            exercise_id: { type: 'string' },
            set_index: { type: 'integer', minimum: 0 },
          },
          required: ['exercise_id', 'set_index'],
        },
      },
      async (args = {}) => {
        highlightedSetKey = `${args.exercise_id}:${args.set_index}`;
        exerciseFlashId = args.exercise_id;
        renderView();
        return {
          content: [{ type: 'text', text: `Highlighted set #${Number(args.set_index) + 1}.` }],
          structuredContent: { exercise_id: args.exercise_id, set_index: args.set_index, highlighted: true },
        };
      },
    ) || (() => {});

    const onVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshDraftFromServer({ force: false });
    };
    const hasDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
    const hasWin = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
    if (hasDoc) document.addEventListener('visibilitychange', onVisibilityOrFocus);
    if (hasWin) window.addEventListener('focus', onVisibilityOrFocus);
    unsubVisibility = () => {
      if (hasDoc && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      }
      if (hasWin && typeof window.removeEventListener === 'function') {
        window.removeEventListener('focus', onVisibilityOrFocus);
      }
    };
  };

  async function flushBeforeAction() {
    clearTimeout(syncTimer);
    syncTimer = null;
    while (inFlightSync) {
      await inFlightSync;
    }
    clearTimeout(syncTimer);
    syncTimer = null;
    const serialized = serializeWorkoutSession(localSession);
    if (
      !stopped &&
      !closedState &&
      draftId &&
      !conflictDraft &&
      isSessionSyncable(serialized) &&
      !compareDrafts(serialized, serializeWorkoutSession(baseSession))
    ) {
      await syncNow();
      clearTimeout(syncTimer);
      syncTimer = null;
    }
  }


  async function handleFinishWorkout() {
    if (saving || closedState) return;
    if (conflictDraft) {
      statusError = 'Resolve the draft changes above before finishing.';
      renderView();
      return;
    }
    const serialized = serializeWorkoutSession(localSession);
    if (serialized.exercises.length === 0) {
      statusError = 'Add at least one exercise before finishing the workout.';
      renderView();
      return;
    }
    if (!isSessionSyncable(serialized)) {
      statusError = 'Fill in the workout title and every exercise name before finishing.';
      renderView();
      container.querySelector('[data-ex-name]:placeholder-shown, input[required]:invalid')?.focus?.({ preventScroll: true });
      return;
    }
    if (syncBusy) {
      statusError = 'Syncing latest edits — try Finish again in a moment.';
      renderView();
      return;
    }

    clearTimeout(syncTimer);
    saving = true;
    statusError = '';
    renderView();

    try {
      const response = await host.call('save_workout_session', {
        record_id: draftId,
        revision,
        ended_at: new Date().toISOString(),
        session: serialized,
      });
      if (stopped) return;
      if (response.conflict) {
        saving = false;
        acceptRemoteDraft(response.draft);
        return;
      }
      stopAllTimers();
      const savedPayload = response.payload ?? serialized;
      const savedId = response.id || draftId;
      const finishedAt = response.finished_at || new Date().toISOString();
      const { totalSets, doneSets } = getSessionStats(savedPayload, startedAt);
      finishedRecord = { id: savedId, payload: savedPayload, finished_at: finishedAt };
      closedState = 'finished';
      host.setWidgetState?.({ recordId: savedId, saved: finishedRecord });
      void host.pushModelContext?.(
        `User finished and saved workout "${savedPayload.title}" (${doneSets}/${totalSets} sets).`,
      );
      if (typeof onTransition === 'function') {
        transition({ widget: 'workout-session', record_id: savedId, finished_at: finishedAt, payload: savedPayload });
        return;
      }
      renderView();
    } catch (err) {
      saving = false;
      statusError = err?.message || 'Save unconfirmed. You can retry Finish.';
      renderView();
    }
  }

  async function handleKeepDraft() {
    if (saving) return;
    saving = true;
    confirmCloseOpen = false;
    await flushBeforeAction();
    if (stopped) return;
    stopAllTimers();
    saving = false;
    closedState = 'paused';
    const { totalSets, doneSets } = getSessionStats(localSession, startedAt);
    persistWidgetWorkout();
    void host.pushModelContext?.(
      `User paused workout "${localSession.title}" (${doneSets}/${totalSets} sets completed, draft ${draftId}, rev ${revision}).`,
    );
    renderView();
  }

  async function handleDiscardWorkout() {
    if (saving) return;
    saving = true;
    statusError = '';
    renderView();
    try {
      await host.call('discard_workout_draft', { draft_id: draftId });
      if (stopped) return;
      stopAllTimers();
      confirmCloseOpen = false;
      closedState = 'discarded';
      host.setWidgetState?.({});
      void host.pushModelContext?.(`User discarded workout draft "${localSession.title}" (${draftId}).`);
      renderView();
    } catch (err) {
      saving = false;
      statusError = err?.message || 'Could not discard workout draft. Try again.';
      renderView();
    }
  }

  function buildSwapStrip(ex) {
    let swapInputRef = null;
    return el(
      'form',
      {
        className: 'nk-swap-strip',
        onSubmit: (e) => {
          e.preventDefault();
          const nextName = swapInputRef?.value?.trim();
          if (!nextName) return;
          ex.name = nextName.slice(0, 120);
          swapExerciseId = null;
          persistWidgetWorkout();
          scheduleSync();
          renderView();
        },
      },
      el('span', { style: 'color:var(--edition-accent-text); font-weight:600;' }, `Replace "${ex.name || 'exercise'}" (keeps sets):`),
      el(
        'div',
        { className: 'nk-row nk-flex-1', style: 'min-width:180px;' },
        (swapInputRef = el('input', {
          type: 'text',
          className: 'nk-input nk-flex-1',
          style: 'min-height:30px; font-size:12px; background:var(--surface);',
          placeholder: 'New exercise name…',
          maxLength: 120,
          'aria-label': 'Replacement exercise name',
        })),
        el('button', { type: 'submit', className: 'nk-btn nk-btn-primary nk-btn-sm' }, 'Apply'),
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-ghost nk-btn-sm',
            onClick: () => {
              swapExerciseId = null;
              renderView();
            },
          },
          'Cancel',
        ),
      ),
    );
  }

  function buildSetRow(ex, kind, set, sIdx) {
    const gridClass = `nk-set-grid-${kind}`;
    const inputs = buildKindSetInputs(kind, set, sIdx, {
      exId: ex.id,
      onFieldInput: (field, val) => {
        set[field] = val;
        announceActiveTarget(ex, sIdx);
        persistWidgetWorkout();
        scheduleSync();
      },
    });

    const checkBtn = el(
      'button',
      {
        type: 'button',
        className: `nk-check-btn${set.done ? ' done' : ''}`,
        'aria-pressed': set.done ? 'true' : 'false',
        'aria-label': `Mark set ${sIdx + 1} complete`,
        onClick: (e) => {
          set.done = !set.done;
          e.currentTarget.classList.toggle('done', set.done);
          e.currentTarget.setAttribute('aria-pressed', set.done ? 'true' : 'false');
          announceActiveTarget(ex, sIdx);
          persistWidgetWorkout();
          scheduleSync();
          if (set.done) {
            const hadRest = restTimerSec != null;
            startRestTimer(90);
            if (!hadRest) {
              renderView();
              return;
            }
            updateRestTextInPlace();
          }
          updateProgressInPlace();
        },
      },
      '✓',
    );

    const noteVisible = Boolean(set.detail || set._showNote);

    const rowKey = `${ex.id}:${sIdx}`;
    const rowHighlight = highlightedSetKey === rowKey ? ' nk-exercise-flash' : '';

    return el(
      'div',
      {
        className: `nk-stack-xs${rowHighlight}`,
        dataset: { setRow: rowKey },
        onFocusin: () => announceActiveTarget(ex, sIdx),
        onClick: () => announceActiveTarget(ex, sIdx),
      },
      el(
        'div',
        { className: gridClass },
        el('span', { className: 'nk-text-xs nk-strong nk-muted nk-col-center nk-tabular' }, String(sIdx + 1)),
        ...inputs,
        el('div', { className: 'nk-row nk-col-center', style: 'justify-content:center;' }, checkBtn),
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-ghost nk-btn-icon',
            style: 'width:28px; height:28px; min-height:28px;',
            'aria-label': `Remove set ${sIdx + 1}`,
            disabled: ex.sets.length <= 1,
            onClick: () => {
              if (ex.sets.length <= 1) return;
              ex.sets.splice(sIdx, 1);
              persistWidgetWorkout();
              scheduleSync();
              renderView();
            },
          },
          '×',
        ),
      ),
      noteVisible
        ? el(
            'div',
            { className: 'nk-set-note-wrap' },
            el('input', {
              type: 'text',
              maxLength: 100,
              className: 'nk-input',
              style: 'min-height:28px; font-size:12px; padding:2px 8px;',
              placeholder: 'Set note (e.g. RPE 8)…',
              value: set.detail || '',
              'aria-label': `Set ${sIdx + 1} note`,
              dataset: { setNote: `${ex.id}:${sIdx}` },
              onInput: (e) => {
                set.detail = e.target.value;
                persistWidgetWorkout();
                scheduleSync();
              },
            }),
          )
        : null,
    );
  }

  function buildExerciseCard(ex, exIdx) {
    const kind = inferExerciseKind(ex);
    const meta = EXERCISE_TYPE_META[kind] || EXERCISE_TYPE_META.strength;
    const gridClass = `nk-set-grid-${kind}`;
    const flashClass = exerciseFlashId === ex.id ? ' nk-exercise-flash' : '';

    const moveBtn = (dir, symbol, label, disabled) =>
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-ghost nk-btn-icon',
          title: label,
          'aria-label': `${label} (${ex.name || 'exercise'})`,
          disabled,
          onClick: () => {
            localSession.exercises = reorderExercises(localSession.exercises, ex.id, dir);
            persistWidgetWorkout();
            scheduleSync();
            renderView();
          },
        },
        symbol,
      );

    const card = el(
      'section',
      {
        className: `nk-ex-card nk-stack-sm${flashClass}`,
        draggable: true,
        dataset: { exId: ex.id },
        onPointerdown: (e) => {
          lastPointerTarget = e.target;
        },
        onDragstart: (e) => {
          if (lastPointerTarget?.closest?.('input, select, textarea, button')) {
            e.preventDefault();
            return;
          }
          dragExId = ex.id;
          card.classList.add('dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', ex.id);
          }
        },
        onDragend: () => {
          dragExId = null;
          card.classList.remove('dragging');
          for (const node of container.querySelectorAll('.drag-over')) node.classList.remove('drag-over');
        },
        onDragover: (e) => {
          e.preventDefault();
          if (dragExId && dragExId !== ex.id) card.classList.add('drag-over');
        },
        onDragleave: () => card.classList.remove('drag-over'),
        onDrop: (e) => {
          e.preventDefault();
          card.classList.remove('drag-over');
          if (!dragExId || dragExId === ex.id) return;
          localSession.exercises = reorderExercises(localSession.exercises, dragExId, ex.id);
          dragExId = null;
          persistWidgetWorkout();
          scheduleSync();
          renderView();
        },
      },
      el(
        'div',
        { className: 'nk-between nk-wrap' },
        el(
          'div',
          { className: 'nk-row-sm nk-flex-1', style: 'min-width:140px;' },
          el('span', {
            className: 'nk-drag-handle',
            title: 'Drag to reorder',
            'aria-label': 'Drag to reorder',
            onPointerdown: (e) => {
              if (e?.pointerType && e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
              const startY = typeof e.clientY === 'number' ? e.clientY : null;
              if (startY == null) return;
              let movedTarget = null;
              const onMove = (ev) => {
                if (typeof document === 'undefined' || typeof document.elementFromPoint !== 'function') return;
                const hit = document.elementFromPoint(ev.clientX, ev.clientY);
                const overCard = hit?.closest?.('[data-ex-id]');
                const overId = overCard?.dataset?.exId;
                if (overId && overId !== ex.id) {
                  movedTarget = overId;
                }
              };
              const onUp = () => {
                if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                  window.removeEventListener('pointermove', onMove);
                  window.removeEventListener('pointerup', onUp);
                  window.removeEventListener('pointercancel', onUp);
                }
                if (movedTarget) {
                  localSession.exercises = reorderExercises(localSession.exercises, ex.id, movedTarget);
                  persistWidgetWorkout();
                  scheduleSync();
                  renderView();
                }
              };
              if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
                window.addEventListener('pointermove', onMove, { passive: true });
                window.addEventListener('pointerup', onUp, { passive: true });
                window.addEventListener('pointercancel', onUp, { passive: true });
              }
            },
          }, '⠿'),
          el('input', {
            type: 'text',
            className: 'nk-input nk-input-inline nk-flex-1',
            value: ex.name,
            placeholder: 'Exercise name…',
            required: true,
            maxLength: 120,
            'aria-label': 'Exercise name',
            dataset: { exName: ex.id },
            onInput: (e) => {
              ex.name = e.target.value;
              persistWidgetWorkout();
              scheduleSync();
            },
          }),
        ),
        el(
          'div',
          { className: 'nk-row-sm nk-wrap' },
          buildExerciseKindSelect(
            kind,
            (e) => {
              const nextKind = e.target.value;
              ex.kind = nextKind;
              for (const s of ex.sets) clearIrrelevantFieldsForKind(s, nextKind);
              persistWidgetWorkout();
              scheduleSync();
              renderView();
            },
            { dataset: { exType: ex.id } },
          ),
          moveBtn('top', '⤒', 'Move to top', exIdx === 0),
          moveBtn('up', '↑', 'Move up', exIdx === 0),
          moveBtn('down', '↓', 'Move down', exIdx === localSession.exercises.length - 1),
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-accent nk-btn-sm',
              onClick: () => {
                swapExerciseId = swapExerciseId === ex.id ? null : ex.id;
                renderView();
                if (swapExerciseId === ex.id) {
                  container.querySelector(`[data-ex-id="${ex.id}"] .nk-swap-strip input`)?.focus?.({ preventScroll: true });
                }
              },
            },
            'Swap',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-ghost nk-btn-icon',
              title: 'Remove exercise',
              'aria-label': `Remove ${ex.name || 'exercise'}`,
              onClick: () => {
                localSession.exercises = localSession.exercises.filter((item) => item.id !== ex.id);
                persistWidgetWorkout();
                scheduleSync();
                renderView();
              },
            },
            '×',
          ),
        ),
      ),
      swapExerciseId === ex.id ? buildSwapStrip(ex) : null,
      el(
        'div',
        { className: `${gridClass} nk-set-header` },
        el('span', { className: 'nk-col-center' }, 'Set'),
        ...meta.cols.map((col) => el('span', { className: 'nk-col-center' }, col)),
        el('span', { className: 'nk-col-center' }, 'Done'),
        el('span', null),
      ),
      el('div', { className: 'nk-stack-xs' }, ...ex.sets.map((s, sIdx) => buildSetRow(ex, kind, s, sIdx))),
      el(
        'div',
        { className: 'nk-between' },
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-ghost nk-btn-sm',
            disabled: ex.sets.length >= 20,
            onClick: () => {
              if (ex.sets.length >= 20) return;
              const prevSet = ex.sets[ex.sets.length - 1] || {};
              ex.sets.push(makeDefaultSetForKind(kind, prevSet));
              const newIdx = ex.sets.length - 1;
              persistWidgetWorkout();
              scheduleSync();
              renderView();
              nudgeDownIntoView(container.querySelector(`[data-set-row="${ex.id}:${newIdx}"]`), 48);
            },
          },
          '+ Add set',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-ghost nk-btn-sm',
            onClick: () => {
              const lastSet = ex.sets[ex.sets.length - 1];
              if (!lastSet) return;
              lastSet._showNote = !lastSet._showNote;
              renderView();
              if (lastSet._showNote) {
                container.querySelector(`[data-set-note="${ex.id}:${ex.sets.length - 1}"]`)?.focus?.({ preventScroll: true });
              }
            },
          },
          '+ Note',
        ),
      ),
    );

    return card;
  }

  function buildBanners(doneSets) {
    const banners = [];
    if (conflictDraft) {
      banners.push(
        el(
          'div',
          { className: 'nk-banner nk-banner-warning nk-stack-sm' },
          el(
            'div',
            { className: 'nk-text-xs' },
            el('strong', { style: 'display:block;' }, 'Draft updated elsewhere'),
            el('span', { className: 'nk-muted' }, 'Another update changed overlapping parts of this workout. Load the latest draft or keep your edits?'),
          ),
          el(
            'div',
            { className: 'nk-row nk-wrap' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-sm',
                onClick: () => {
                  const latest = conflictDraft;
                  conflictDraft = null;
                  statusError = '';
                  baseSession = cloneSession(latest.payload);
                  localSession = cloneSession(latest.payload);
                  revision = latest.revision;
                  syncState = 'synced';
                  persistWidgetWorkout();
                  renderView();
                },
              },
              'Load latest draft',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-primary nk-btn-sm',
                onClick: () => {
                  const latest = conflictDraft;
                  conflictDraft = null;
                  statusError = '';
                  baseSession = cloneSession(latest.payload);
                  revision = latest.revision;
                  renderView();
                  scheduleSync();
                },
              },
              'Keep my edits',
            ),
          ),
        ),
      );
    }

    if (confirmCloseOpen) {
      banners.push(
        el(
          'div',
          { className: 'nk-banner nk-between nk-wrap' },
          el(
            'div',
            { className: 'nk-text-xs' },
            el('strong', { style: 'display:block;' }, 'Close without finishing?'),
            el('span', { className: 'nk-muted' }, `Keep ${doneSets} logged sets as a draft, or discard completely.`),
          ),
          el(
            'div',
            { className: 'nk-row nk-wrap' },
            el('button', { type: 'button', className: 'nk-btn nk-btn-sm', disabled: saving, onClick: () => void handleKeepDraft() }, 'Keep draft'),
            el(
              'button',
              { type: 'button', className: 'nk-btn nk-btn-danger nk-btn-sm', disabled: saving, onClick: () => void handleDiscardWorkout() },
              saving ? 'Discarding…' : 'Discard workout',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-sm',
                disabled: saving,
                onClick: () => {
                  confirmCloseOpen = false;
                  renderView();
                },
              },
              'Cancel',
            ),
          ),
        ),
      );
    }

    if (restTimerSec != null) {
      banners.push(
        el(
          'div',
          { className: 'nk-rest-bar' },
          el('span', { dataset: { restTimerText: '' } }, `Rest ${formatRestTimer(restTimerSec)}`),
          el(
            'div',
            { className: 'nk-row-sm' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-sm',
                onClick: () => {
                  if (restTimerSec != null) {
                    restTimerSec += 30;
                    updateRestTextInPlace();
                  }
                },
              },
              '+30s',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-sm',
                onClick: () => clearRestTimerInPlace(),
              },
              'Skip',
            ),
          ),
        ),
      );
    }

    if (statusError) {
      banners.push(el('div', { className: 'nk-banner nk-banner-danger nk-text-xs', role: 'status' }, statusError));
    }

    return banners;
  }


  function renderClosedCard(isFs) {
    const { totalSets, doneSets } = getSessionStats(localSession, startedAt);
    let inner;

    if (closedState === 'discarded') {
      inner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-muted' }, 'Draft discarded')),
        el('p', { className: 'nk-strong', style: 'margin:0; font-size:16px;' }, 'Workout closed without saving'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, 'Removed cleanly so it will not interfere with future sessions.'),
      );
    } else if (closedState === 'paused') {
      inner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-draft' }, `Paused · ${doneSets}/${totalSets} sets`)),
        el('p', { className: 'nk-strong', style: 'margin:0; font-size:16px;' }, localSession.title || 'Active Workout'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, `Synced (rev ${revision}). Resume anytime or discard.`),
        statusError ? el('p', { className: 'nk-text-xs', style: 'margin:0; color:var(--negative);' }, statusError) : null,
        el(
          'div',
          { className: 'nk-row nk-wrap' },
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-primary',
              onClick: () => {
                closedState = null;
                statusError = '';
                startPolling();
                renderView();
              },
            },
            'Resume workout',
          ),
          el(
            'button',
            { type: 'button', className: 'nk-btn nk-btn-danger', disabled: saving, onClick: () => void handleDiscardWorkout() },
            saving ? 'Discarding…' : 'Discard',
          ),
        ),
      );
    } else {
      const payload = finishedRecord?.payload || localSession;
      inner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-saved' }, '✓ Saved to NoriKori')),
        el('h3', { className: 'nk-card-title' }, payload.title || 'Workout Saved'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, `${doneSets} of ${totalSets} sets completed`),
      );
    }

    const card = isFs
      ? el(
          'section',
          { className: 'nk-card nk-card-fs nk-fs-shell', dataset: { pillar: 'fitness' } },
          el(
            'header',
            { className: 'nk-fs-header' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-icon',
                'aria-label': 'Exit expanded view',
                onClick: () => host.exitFullscreen(),
              },
              '‹',
            ),
            el('h2', { className: 'nk-fs-title nk-flex-1' }, localSession.title || 'Workout'),
          ),
          el('div', { className: 'nk-fs-main', dataset: { scrollKey: 'fs-main' } }, el('div', { className: 'nk-fs-content' }, inner)),
        )
      : el('section', { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } }, inner);

    if (!isFs) unsubTap = host.bindTapToFullscreen(card);
    return card;
  }

  function renderView() {
    if (stopped) return;
    unsubTap();

    const isFs = host.getDisplayMode() === 'fullscreen';
    if (closedState) {
      preserveScroll(container, () => container.replaceChildren(renderClosedCard(isFs)));
      return;
    }

    const { totalSets, doneSets, pct, elapsedMin } = getSessionStats(localSession, startedAt);
    const exerciseCards = localSession.exercises.map((ex, idx) => buildExerciseCard(ex, idx));
    const banners = buildBanners(doneSets);

    const addExerciseBtn = el(
      'button',
      {
        type: 'button',
        className: 'nk-btn',
        disabled: localSession.exercises.length >= 20,
        onClick: () => {
          if (localSession.exercises.length >= 20) return;
          const newId = makeUuid();
          localSession.exercises.push({
            id: newId,
            name: '',
            kind: 'strength',
            sets: [makeDefaultSetForKind('strength')],
          });
          persistWidgetWorkout();
          scheduleSync();
          renderView();
          const nameInput = container.querySelector(`[data-ex-name="${newId}"]`);
          nameInput?.focus?.({ preventScroll: true });
          nudgeDownIntoView(nameInput?.closest?.('.nk-ex-card') ?? nameInput, 72);
        },
      },
      '+ Add exercise',
    );

    const syncPillText =
      syncState === 'syncing'
        ? 'Syncing…'
        : syncState === 'invalid'
          ? (isFs ? 'Name req.' : 'Add exercise name to sync')
          : syncState === 'error'
            ? (isFs ? 'Offline' : 'Sync paused · edits kept')
            : syncState === 'conflict'
              ? 'Conflict'
              : (isFs ? `rev ${revision}` : `Synced · rev ${revision}`);
    const syncPillClass = syncState === 'synced' ? 'nk-pill nk-pill-saved' : 'nk-pill nk-pill-draft';

    const exerciseListNodes = exerciseCards.length
      ? exerciseCards
      : [
          el(
            'div',
            { className: 'nk-sunken-box nk-stack-xs', style: 'text-align:center; padding:18px 14px;' },
            el('div', { className: 'nk-strong nk-text-sm' }, 'Open workout ready'),
            el(
              'div',
              { className: 'nk-text-xs nk-muted' },
              'Tap + Add exercise below to start.',
            ),
          ),
        ];

    let card;
    if (isFs) {
      card = el(
        'section',
        { className: 'nk-card nk-card-fs nk-fs-shell', dataset: { pillar: 'fitness' } },
        el(
          'header',
          { className: 'nk-fs-header' },
          el(
            'div',
            { className: 'nk-row nk-flex-1 nk-min-0' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-icon',
                'aria-label': 'Exit expanded view',
                title: 'Exit expanded view',
                onClick: () => host.exitFullscreen(),
              },
              '‹',
            ),
            el(
              'div',
              { className: 'nk-min-0 nk-flex-1' },
              el(
                'div',
                { className: 'nk-row-sm' },
                el('h2', { className: 'nk-fs-title nk-truncate' }, localSession.title || 'Active Workout'),
                el('span', { className: syncPillClass, style: 'font-size:11px; cursor:pointer;', title: 'Tap to sync latest edits', dataset: { syncPill: 'compact', noFs: '' }, onClick: () => void refreshDraftFromServer({ force: true }) }, syncPillText),
              ),
              el('div', { className: 'nk-text-xs nk-muted', dataset: { progressSummary: 'compact' } }, `${doneSets}/${totalSets} sets · ${elapsedMin}m`),
            ),
          ),
          el(
            'div',
            { className: 'nk-row-sm nk-shrink-0' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-primary nk-btn-sm',
                disabled: saving,
                dataset: { finishLabel: 'compact' },
                onClick: () => void handleFinishWorkout(),
              },
              saving ? 'Saving…' : 'Finish',
            ),
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-icon',
                title: 'Close without saving',
                'aria-label': 'Close without saving',
                onClick: () => {
                  confirmCloseOpen = !confirmCloseOpen;
                  renderView();
                },
              },
              '×',
            ),
          ),
        ),
        el('div', { className: 'nk-progress-track' }, el('div', { className: 'nk-progress-fill', style: `width:${pct}%` })),
        el(
          'div',
          { className: 'nk-fs-body' },
          el(
            'div',
            { className: 'nk-fs-main', dataset: { scrollKey: 'fs-main' } },
            el('div', { className: 'nk-fs-content nk-stack' }, ...banners, el('div', { className: 'nk-stack-sm' }, ...exerciseListNodes), addExerciseBtn),
          ),
        ),
      );
    } else {
      card = el(
        'section',
        { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } },
        el(
          'div',
          { className: 'nk-card-header' },
          el(
            'div',
            { className: 'nk-min-0 nk-stack-xs nk-flex-1' },
            el(
              'div',
              { className: 'nk-row-sm nk-wrap' },
              el('span', { className: 'nk-pill nk-pill-fitness' }, 'Active Workout'),
              el('span', { className: syncPillClass, style: 'cursor:pointer;', title: 'Tap to sync latest edits', dataset: { syncPill: 'full', noFs: '' }, onClick: () => void refreshDraftFromServer({ force: true }) }, syncPillText),
            ),
            el('h3', { className: 'nk-card-title' }, localSession.title || 'Active Workout'),
            el(
              'p',
              { className: 'nk-text-xs nk-muted', style: 'margin:0;', dataset: { progressSummary: 'full' } },
              `${doneSets} of ${totalSets} sets (${pct}%) · ${localSession.exercises.length} exercises · ${elapsedMin} min`,
            ),
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-ghost nk-btn-icon nk-shrink-0',
              title: 'Close without saving',
              'aria-label': 'Close without saving',
              onClick: () => {
                confirmCloseOpen = !confirmCloseOpen;
                renderView();
              },
            },
            '×',
          ),
        ),
        el('div', { className: 'nk-progress-track' }, el('div', { className: 'nk-progress-fill', style: `width:${pct}%` })),
        el(
          'div',
          { className: 'nk-pad nk-stack' },
          ...banners,
          el('div', { className: 'nk-stack-sm' }, ...exerciseListNodes),
          el(
            'div',
            { className: 'nk-row nk-wrap' },
            addExerciseBtn,
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-primary nk-flex-1',
                disabled: saving,
                dataset: { finishLabel: 'full' },
                onClick: () => void handleFinishWorkout(),
              },
              saving ? 'Saving…' : `Finish workout (${doneSets}/${totalSets})`,
            ),
          ),
        ),
      );
      unsubTap = host.bindTapToFullscreen(card);
    }

    preserveScroll(container, () => container.replaceChildren(card));
  }

  if (result?.finished_at) {
    closedState = 'finished';
    finishedRecord = {
      id: draftId,
      payload: serializeWorkoutSession(localSession),
      finished_at: result.finished_at,
    };
  }

  unsubMode = host.onDisplayModeChange(() => renderView());
  if (!closedState) setupLiveSyncBridges();
  renderView();
  if (!closedState && !compareDrafts(serializeWorkoutSession(localSession), serializeWorkoutSession(baseSession))) {
    scheduleSync();
  }

  return cleanup;
}
