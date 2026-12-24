import { buildConfirmDeleteBar, el, nudgeDownIntoView, preserveScroll } from '../dom.js';
import { inferExerciseKind } from '../workoutLogic.js';
import {
  EXERCISE_TYPE_META,
  buildExerciseKindSelect,
  buildKindSetInputs,
  makeUuid,
  serializeWorkoutSession,
  toFiniteNonNegative,
} from './workoutSession.js';

/**
 * Normalize saved workout sets (which arrive with `completed` from DB RPCs or
 * `done` from drafts) into canonical `SessionSet` objects using `done` only.
 */
export function normalizeSavedWorkoutSets(sets) {
  return (Array.isArray(sets) ? sets : []).map((s) => {
    const detailRaw = s?.detail != null ? String(s.detail).trim() : '';
    return {
      reps: toFiniteNonNegative(s?.reps, { integer: true }),
      weight: toFiniteNonNegative(s?.weight),
      duration_seconds: toFiniteNonNegative(s?.duration_seconds),
      distance_meters: toFiniteNonNegative(s?.distance_meters),
      detail: detailRaw ? detailRaw.slice(0, 100) : null,
      done: Boolean(s?.done ?? s?.completed ?? false),
    };
  });
}

/**
 * Format a single set into a compact human-readable summary string for
 * `strength`, `timed`, `cardio`, or `bodyweight` exercises.
 */
export function formatSetSummary(kindOrSet, maybeSet) {
  const isOneArg = typeof kindOrSet === 'object' && kindOrSet !== null && maybeSet === undefined;
  const set = isOneArg ? kindOrSet : (maybeSet || {});
  const kind = isOneArg ? inferExerciseKind({ sets: [set] }) : (kindOrSet || 'strength');

  const duration = set.duration_seconds ?? set.duration;
  const distance = set.distance_meters ?? set.distance;
  const detail = set.detail ?? set.note ?? null;

  if (kind === 'timed') {
    return [duration != null ? `${duration}s` : null, set.weight != null ? `${set.weight} kg` : 'Bodyweight', detail || null]
      .filter(Boolean)
      .join(' · ');
  }
  if (kind === 'cardio') {
    return [duration != null ? `${duration}s` : null, distance != null ? `${distance} m` : null, detail || null]
      .filter(Boolean)
      .join(' · ') || 'Logged';
  }
  if (kind === 'bodyweight') {
    return [set.reps != null ? `${set.reps} reps` : null, detail || null].filter(Boolean).join(' · ') || 'Logged';
  }
  return (
    [set.reps != null ? `${set.reps} reps` : null, set.weight != null ? `${set.weight} kg` : null, detail || null]
      .filter(Boolean)
      .join(' · ') || 'Logged'
  );
}

/**
 * Build the strict `update_saved_workout` tool arguments, normalizing `completed`
 * into `done` and stripping all extra keys forbidden by `SessionSet`.
 */
export function buildSavedWorkoutUpdateArgs(workoutId, session) {
  const normalizedInput = {
    title: session?.title ?? '',
    description: session?.description ?? null,
    exercises: (Array.isArray(session?.exercises) ? session.exercises : []).map((ex) => ({
      id: ex?.id || makeUuid(),
      name: ex?.name ?? '',
      kind: ex?.kind ?? null,
      sets: normalizeSavedWorkoutSets(ex?.sets),
    })),
  };
  return {
    workout_id: workoutId,
    session: serializeWorkoutSession(normalizedInput),
  };
}

function normalizeWorkoutPayload(payload) {
  return {
    title: payload?.title ?? 'Saved Workout',
    description: payload?.description ?? null,
    exercises: (Array.isArray(payload?.exercises) ? payload.exercises : []).map((ex) => {
      const sets = normalizeSavedWorkoutSets(ex?.sets);
      return {
        id: ex?.id || makeUuid(),
        name: ex?.name ?? '',
        kind: ex?.kind ?? inferExerciseKind({ ...ex, sets }),
        sets,
      };
    }),
  };
}

function formatDateLabel(finishedAt) {
  if (!finishedAt) return 'Saved workout';
  const parsed = new Date(finishedAt);
  if (!Number.isFinite(parsed.getTime())) return 'Saved workout';
  return parsed.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function computeTotals(session) {
  let totalSets = 0;
  let totalVol = 0;
  for (const ex of session.exercises || []) {
    for (const s of ex.sets || []) {
      totalSets += 1;
      const completed = s.done ?? s.completed ?? true;
      if (completed && s.reps && s.weight) {
        totalVol += Number(s.reps) * Number(s.weight);
      }
    }
  }
  return { totalSets, totalVol: Math.round(totalVol) };
}

/**
 * Render the Saved Workout Recap widget with expandable exercise summaries and
 * in-place editing persisted via `update_saved_workout` (no `×` discard when read-only).
 */
export function renderSavedWorkout(container, result, host) {
  let stopped = false;
  let unsubMode = () => {};
  let unsubTap = () => {};

  const cleanup = () => {
    stopped = true;
    unsubMode();
    unsubTap();
  };

  const workoutId = result?.record_id;
  const cachedState = host.getWidgetState?.();
  const matchesCached = Boolean(workoutId && cachedState?.recordId === workoutId);
  const cachedSaved =
    matchesCached && cachedState?.saved?.id === workoutId
      ? cachedState.saved
      : null;
  const cachedPayload = cachedSaved?.payload ?? (cachedSaved?.title !== undefined ? cachedSaved : null);
  const dateLabel = formatDateLabel(cachedSaved?.finished_at ?? result?.finished_at);
  let savedSession = normalizeWorkoutPayload(cachedPayload ?? result?.payload);
  let deleted = Boolean(matchesCached && cachedState?.deleted);
  let confirmDelete = false;
  let deleting = false;
  let editSession = null;
  let editing = false;
  let saving = false;
  let statusMsg = '';
  let statusIsError = false;

  const enterEdit = () => {
    editSession = normalizeWorkoutPayload(savedSession);
    editing = true;
    confirmDelete = false;
    statusMsg = '';
    statusIsError = false;
    renderView();
  };

  const cancelEdit = () => {
    editSession = null;
    editing = false;
    statusMsg = '';
    statusIsError = false;
    renderView();
  };

  async function deleteSavedWorkout() {
    if (deleting || saving || !workoutId) return;
    deleting = true;
    statusMsg = '';
    statusIsError = false;
    renderView();

    try {
      const res = await host.call('delete_workout', { workout_id: workoutId });
      if (stopped) return;
      if (res?.deleted === false) {
        throw new Error('Workout could not be deleted from NoriKori.');
      }
      const title = savedSession.title || 'Saved Workout';
      deleted = true;
      confirmDelete = false;
      deleting = false;
      host.setWidgetState?.({ recordId: workoutId, deleted: true });
      void host.pushModelContext?.(`Deleted saved workout "${title}" (${workoutId}) from NoriKori.`);
      renderView();
    } catch (err) {
      if (stopped) return;
      deleting = false;
      statusMsg = err?.message || 'Could not delete saved workout. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  async function saveEdits() {
    if (saving || !editSession) return;
    const args = buildSavedWorkoutUpdateArgs(workoutId, editSession);
    if (
      !args.session.title ||
      args.session.exercises.length === 0 ||
      args.session.exercises.some((ex) => !ex.name || ex.sets.length === 0)
    ) {
      statusMsg = 'Enter a workout title, exercise names, and at least one set per exercise.';
      statusIsError = true;
      renderView();
      return;
    }

    saving = true;
    statusMsg = '';
    statusIsError = false;
    renderView();

    try {
      const updated = await host.call('update_saved_workout', args);
      if (stopped) return;
      savedSession = normalizeWorkoutPayload(updated?.payload ?? args.session);
      editSession = null;
      editing = false;
      saving = false;
      statusMsg = 'Updated saved workout in place.';
      statusIsError = false;
      host.setWidgetState?.({ recordId: workoutId, saved: { id: workoutId, payload: savedSession } });
      void host.pushModelContext?.(`User updated saved workout "${savedSession.title}" (${workoutId}).`);
      renderView();
    } catch (err) {
      if (stopped) return;
      saving = false;
      statusMsg = err?.message || 'Could not update saved workout. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  function buildEditableSetRow(ex, set, sIdx) {
    const kind = ex.kind || inferExerciseKind(ex);
    const inputs = buildKindSetInputs(kind, set, sIdx, {
      exId: ex.id,
      onFieldInput: (field, val) => {
        set[field] = val;
      },
    });

    const doneBtn = el(
      'button',
      {
        type: 'button',
        className: `nk-check-btn${set.done ? ' done' : ''}`,
        'aria-pressed': set.done ? 'true' : 'false',
        'aria-label': `Toggle set ${sIdx + 1} completed`,
        onClick: (e) => {
          set.done = !set.done;
          e.currentTarget.classList.toggle('done', set.done);
          e.currentTarget.setAttribute('aria-pressed', set.done ? 'true' : 'false');
        },
      },
      '✓',
    );

    return el(
      'div',
      { className: `nk-set-grid-${kind}`, dataset: { savedSetRow: `${ex.id}:${sIdx}` } },
      el('span', { className: 'nk-text-xs nk-strong nk-muted nk-col-center' }, `#${sIdx + 1}`),
      ...inputs,
      el('div', { className: 'nk-row', style: 'justify-content:center;' }, doneBtn),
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
            renderView();
          },
        },
        '×',
      ),
    );
  }

  function buildExerciseList(session) {
    if (!editing) {
      return session.exercises.map((ex) => {
        const kind = ex.kind || inferExerciseKind(ex);
        const typeLabel = EXERCISE_TYPE_META[kind]?.label || 'Strength';
        return el(
          'details',
          { className: 'nk-ex-card', open: true },
          el(
            'summary',
            { className: 'nk-between' },
            el('span', { className: 'nk-strong' }, ex.name),
            el('span', { className: 'nk-pill nk-pill-muted' }, typeLabel),
          ),
          el(
            'div',
            { className: 'nk-stack-xs', style: 'margin-top:8px;' },
            ...ex.sets.map((s, idx) =>
              el(
                'div',
                { className: 'nk-between nk-text-xs', style: 'padding:4px 0; border-bottom:1px solid var(--border);' },
                el('span', { className: 'nk-muted' }, `Set ${idx + 1}`),
                el('strong', { className: 'nk-tabular' }, `${formatSetSummary(kind, s)}${s.done ? '' : ' (skipped)'}`),
              ),
            ),
          ),
        );
      });
    }

    return session.exercises.map((ex, exIdx) => {
      const kind = ex.kind || inferExerciseKind(ex);
      const meta = EXERCISE_TYPE_META[kind] || EXERCISE_TYPE_META.strength;
      return el(
        'section',
        { className: 'nk-ex-card nk-stack-sm', dataset: { savedExId: ex.id } },
        el(
          'div',
          { className: 'nk-between nk-wrap' },
          el('input', {
            type: 'text',
            className: 'nk-input nk-input-inline nk-flex-1',
            value: ex.name,
            placeholder: 'Exercise name…',
            required: true,
            maxLength: 120,
            'aria-label': 'Exercise name',
            dataset: { savedExName: ex.id },
            onInput: (e) => {
              ex.name = e.target.value;
            },
          }),
          el(
            'div',
            { className: 'nk-row-sm' },
            buildExerciseKindSelect(kind, (e) => {
              ex.kind = e.target.value;
              renderView();
            }),
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-icon',
                'aria-label': `Remove ${ex.name || 'exercise'}`,
                disabled: session.exercises.length <= 1,
                onClick: () => {
                  if (session.exercises.length <= 1) return;
                  session.exercises.splice(exIdx, 1);
                  renderView();
                },
              },
              '×',
            ),
          ),
        ),
        el(
          'div',
          { className: `nk-set-grid-${kind} nk-set-header` },
          el('span', { className: 'nk-col-center' }, 'Set'),
          ...meta.cols.map((c) => el('span', { className: 'nk-col-center' }, c)),
          el('span', { className: 'nk-col-center' }, 'Done'),
          el('span', null),
        ),
        el('div', { className: 'nk-stack-xs' }, ...ex.sets.map((s, sIdx) => buildEditableSetRow(ex, s, sIdx))),
        el(
          'div',
          { className: 'nk-row' },
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-ghost nk-btn-sm',
              disabled: ex.sets.length >= 20,
              onClick: () => {
                if (ex.sets.length >= 20) return;
                const prev = ex.sets[ex.sets.length - 1] || {};
                ex.sets.push({
                  reps: prev.reps ?? null,
                  weight: prev.weight ?? null,
                  duration_seconds: prev.duration_seconds ?? null,
                  distance_meters: prev.distance_meters ?? null,
                  detail: null,
                  done: true,
                });
                const nextIdx = ex.sets.length - 1;
                renderView();
                nudgeDownIntoView(container.querySelector(`[data-saved-set-row="${ex.id}:${nextIdx}"]`), 48);
              },
            },
            '+ Add set',
          ),
        ),
      );
    });
  }

  function renderView() {
    if (stopped) return;
    unsubTap();

    const isFs = host.getDisplayMode() === 'fullscreen';

    if (deleted) {
      const title = savedSession.title || 'Saved Workout';
      const deletedInner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-muted' }, 'Deleted')),
        el('p', { className: 'nk-strong', style: 'margin:0;' }, 'Workout deleted from NoriKori'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, `"${title}" was permanently removed from your account.`),
      );
      const card = isFs
        ? el(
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
                    onClick: () => host.exitFullscreen(),
                  },
                  '‹',
                ),
                el('h2', { className: 'nk-fs-title nk-truncate' }, title),
              ),
            ),
            el('div', { className: 'nk-fs-main' }, el('div', { className: 'nk-fs-content' }, deletedInner)),
          )
        : el('section', { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } }, deletedInner);

      if (!isFs) unsubTap = host.bindTapToFullscreen(card);
      preserveScroll(container, () => container.replaceChildren(card));
      return;
    }

    const active = editing ? editSession : savedSession;
    const { totalSets, totalVol } = computeTotals(active);

    const actionButtons = editing
      ? el(
          'div',
          { className: 'nk-row-sm nk-shrink-0' },
          el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-primary nk-btn-sm',
              style: '--nk-action:var(--edition-success);',
              disabled: saving,
              onClick: () => void saveEdits(),
            },
            saving ? 'Saving…' : 'Save',
          ),
          el('button', { type: 'button', className: 'nk-btn nk-btn-ghost nk-btn-sm', disabled: saving, onClick: cancelEdit }, 'Cancel'),
        )
      : el(
          'div',
          { className: 'nk-row-sm nk-shrink-0' },
          el('button', { type: 'button', className: 'nk-btn nk-btn-sm', disabled: deleting, onClick: enterEdit }, '✎ Edit'),
          workoutId
            ? el(
                'button',
                {
                  type: 'button',
                  className: 'nk-btn nk-btn-ghost nk-btn-sm',
                  style: 'color:var(--negative-text);',
                  disabled: deleting,
                  dataset: { action: 'delete-workout' },
                  onClick: () => {
                    confirmDelete = true;
                    statusMsg = '';
                    statusIsError = false;
                    renderView();
                  },
                },
                'Delete',
              )
            : null,
        );

    const metaEditor = editing
      ? el(
          'div',
          { className: 'nk-stack-xs' },
          el('input', {
            type: 'text',
            className: 'nk-input',
            style: 'font-weight:700;',
            value: active.title,
            placeholder: 'Workout title…',
            required: true,
            maxLength: 120,
            'aria-label': 'Workout title',
            onInput: (e) => {
              active.title = e.target.value;
            },
          }),
          el('input', {
            type: 'text',
            className: 'nk-input',
            value: active.description || '',
            placeholder: 'Workout notes (optional)…',
            maxLength: 500,
            'aria-label': 'Workout notes',
            onInput: (e) => {
              active.description = e.target.value;
            },
          }),
        )
      : null;

    const addExerciseBtn = editing
      ? el(
          'button',
          {
            type: 'button',
            className: 'nk-btn',
            disabled: active.exercises.length >= 20,
            onClick: () => {
              if (active.exercises.length >= 20) return;
              const newId = makeUuid();
              active.exercises.push({
                id: newId,
                name: '',
                kind: 'strength',
                sets: [{ reps: 8, weight: null, duration_seconds: null, distance_meters: null, detail: null, done: true }],
              });
              renderView();
              const inp = container.querySelector(`[data-saved-ex-name="${newId}"]`);
              inp?.focus?.({ preventScroll: true });
              nudgeDownIntoView(inp?.closest?.('.nk-ex-card') ?? inp, 72);
            },
          },
          '+ Add exercise',
        )
      : null;

    const deleteConfirmBanner =
      !editing && confirmDelete
        ? buildConfirmDeleteBar({
            message: 'Delete this saved workout permanently?',
            busy: deleting,
            dataset: { confirmDeleteWorkout: '' },
            confirmDataset: { action: 'confirm-delete-workout' },
            cancelDataset: { action: 'cancel-delete-workout' },
            onConfirm: () => void deleteSavedWorkout(),
            onCancel: () => {
              confirmDelete = false;
              renderView();
            },
          })
        : null;

    const statusBanner = statusMsg
      ? el('div', { className: `nk-banner ${statusIsError ? 'nk-banner-danger' : ''} nk-text-xs`, role: 'status' }, statusMsg)
      : null;

    const content = el(
      'div',
      { className: `${isFs ? 'nk-fs-content ' : ''}nk-stack` },
      deleteConfirmBanner,
      statusBanner,
      metaEditor,
      !editing && active.description ? el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, active.description) : null,
      el('div', { className: 'nk-text-xs nk-muted nk-tabular' }, `${totalSets} structured sets · ${totalVol.toLocaleString()} kg volume`),
      el('div', { className: 'nk-stack-sm' }, ...buildExerciseList(active)),
      addExerciseBtn,
    );

    const card = isFs
      ? el(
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
                  onClick: () => host.exitFullscreen(),
                },
                '‹',
              ),
              el(
                'div',
                { className: 'nk-min-0 nk-flex-1' },
                el('div', { className: 'nk-row-sm nk-wrap' }, el('span', { className: 'nk-pill nk-pill-saved' }, '✓ Saved'), el('span', { className: 'nk-text-xs nk-muted' }, dateLabel)),
                el('h2', { className: 'nk-fs-title nk-truncate' }, active.title || 'Saved Workout'),
              ),
            ),
            actionButtons,
          ),
          el('div', { className: 'nk-fs-main', dataset: { scrollKey: 'fs-recap' } }, content),
        )
      : el(
          'section',
          { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } },
          el(
            'div',
            { className: 'nk-card-header' },
            el(
              'div',
              { className: 'nk-min-0 nk-stack-xs nk-flex-1' },
              el('div', { className: 'nk-row-sm nk-wrap' }, el('span', { className: 'nk-pill nk-pill-saved' }, '✓ Saved'), el('span', { className: 'nk-text-xs nk-muted' }, dateLabel)),
              el('h3', { className: 'nk-card-title' }, active.title || 'Saved Workout'),
            ),
            actionButtons,
          ),
          el('div', { className: 'nk-pad' }, content),
        );

    if (!isFs) unsubTap = host.bindTapToFullscreen(card);
    preserveScroll(container, () => container.replaceChildren(card));
  }

  unsubMode = host.onDisplayModeChange(() => renderView());
  renderView();
  return cleanup;
}
