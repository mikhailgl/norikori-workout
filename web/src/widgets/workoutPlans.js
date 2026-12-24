import { buildConfirmDeleteBar, el, nudgeDownIntoView, preserveScroll } from '../dom.js';
import { makeUuid, renderWorkoutSession } from './workoutSession.js';

/**
 * Return true if a `workout-plans` or `start_workout_plan` payload reports an
 * unfinished active workout draft conflict.
 */
export function hasDraftConflict(payload) {
  return Boolean(payload?.draft_conflict || payload?.active_draft);
}

/**
 * Normalize a template plan into `WorkoutTemplatePayload` (`extra="forbid"`).
 */
export function buildPlanPayload(draftPlan) {
  const descRaw = draftPlan?.description != null ? String(draftPlan.description).trim() : '';
  return {
    name: String(draftPlan?.name ?? '').trim().slice(0, 120),
    description: descRaw ? descRaw.slice(0, 500) : null,
    items: (Array.isArray(draftPlan?.items) ? draftPlan.items : []).map((item) => ({
      ex: String(item?.ex ?? '').trim().slice(0, 120),
      sets: Math.max(1, Math.min(20, Math.round(Number(item?.sets) || 1))),
      reps: Math.max(1, Math.min(100, Math.round(Number(item?.reps) || 1))),
    })),
  };
}

/**
 * Build arguments for `update_workout_plan({ plan_id, plan })`, preserving
 * the existing `plan_id` so edits update in place without creating duplicates.
 */
export function buildPlanUpdateArgs(planId, draftPlan) {
  return {
    plan_id: planId,
    plan: buildPlanPayload(draftPlan),
  };
}

/**
 * Immutably reorder plan items by direction (`top` | `up` | `down`) or target index.
 */
export function reorderPlanItems(items, fromIndex, dirOrTargetIndex) {
  if (!Array.isArray(items) || fromIndex < 0 || fromIndex >= items.length) {
    return Array.isArray(items) ? [...items] : [];
  }
  let toIndex = fromIndex;
  if (dirOrTargetIndex === 'top') toIndex = 0;
  else if (dirOrTargetIndex === 'up') toIndex = Math.max(0, fromIndex - 1);
  else if (dirOrTargetIndex === 'down') toIndex = Math.min(items.length - 1, fromIndex + 1);
  else if (typeof dirOrTargetIndex === 'number' && Number.isInteger(dirOrTargetIndex)) {
    if (dirOrTargetIndex < 0 || dirOrTargetIndex >= items.length) return [...items];
    toIndex = dirOrTargetIndex;
  }
  if (toIndex === fromIndex) return [...items];
  const copy = [...items];
  const [moved] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, moved);
  return copy;
}

function isPlanValid(plan) {
  if (!plan?.name?.trim()) return false;
  if (!Array.isArray(plan.items) || plan.items.length === 0 || plan.items.length > 20) return false;
  return plan.items.every((item) => {
    const sets = Number(item?.sets);
    const reps = Number(item?.reps);
    return (
      String(item?.ex ?? '').trim().length > 0 &&
      Number.isInteger(sets) &&
      sets >= 1 &&
      sets <= 20 &&
      Number.isInteger(reps) &&
      reps >= 1 &&
      reps <= 100
    );
  });
}

function formatSchedule(schedule) {
  if (!schedule) return '';
  if (typeof schedule === 'string') return schedule;
  if (typeof schedule === 'object' && schedule.day) {
    return typeof schedule.slot_index === 'number' ? `${schedule.day} · Slot ${schedule.slot_index + 1}` : String(schedule.day);
  }
  return '';
}

function clonePlan(plan) {
  return {
    id: plan?.id ?? null,
    name: plan?.name ?? '',
    description: plan?.description ?? null,
    schedule: plan?.schedule ?? null,
    items: (Array.isArray(plan?.items) ? plan.items : []).map((item) => ({
      _lid: item._lid || makeUuid(),
      ex: item.ex ?? '',
      sets: item.sets ?? 3,
      reps: item.reps ?? 8,
    })),
  };
}

function buildPlanItemEditorRow(item, idx, total, { onMove, onRemove, nameDataset, dragState = null }) {
  const rowAttrs = {
    className: 'nk-ex-card nk-between nk-wrap',
    style: 'padding:9px 11px;',
  };
  if (dragState) {
    Object.assign(rowAttrs, {
      draggable: true,
      dataset: { planItemIdx: idx, planItemId: item._lid },
      onPointerdown: (e) => {
        dragState.lastPointerTarget = e.target;
      },
      onDragstart: (e) => {
        if (dragState.lastPointerTarget?.closest?.('input, select, textarea, button')) {
          e.preventDefault();
          return;
        }
        dragState.dragIndex = idx;
        row.classList.add('dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }
      },
      onDragend: () => {
        dragState.dragIndex = null;
        row.classList.remove('dragging');
        dragState.clearHighlights();
      },
      onDragover: (e) => {
        e.preventDefault();
        if (dragState.dragIndex !== null && dragState.dragIndex !== idx) row.classList.add('drag-over');
      },
      onDragleave: () => row.classList.remove('drag-over'),
      onDrop: (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        if (dragState.dragIndex === null || dragState.dragIndex === idx) return;
        const from = dragState.dragIndex;
        dragState.dragIndex = null;
        dragState.onDrop(from, idx);
      },
    });
  }

  const row = el(
    'div',
    rowAttrs,
    el(
      'div',
      { className: 'nk-row-sm nk-flex-1', style: 'min-width:150px;' },
      dragState
        ? el('span', { className: 'nk-drag-handle', title: 'Drag to reorder', 'aria-label': 'Drag to reorder' }, '⠿')
        : null,
      el('input', {
        type: 'text',
        className: 'nk-input nk-flex-1',
        style: 'min-height:32px;',
        value: item.ex,
        placeholder: 'Exercise name…',
        required: true,
        maxLength: 120,
        'aria-label': `Exercise ${idx + 1} name`,
        dataset: { [nameDataset]: item._lid },
        onInput: (e) => {
          item.ex = e.target.value;
        },
      }),
    ),
    el(
      'div',
      { className: 'nk-row-sm' },
      el('input', {
        type: 'number',
        min: 1,
        max: 20,
        className: 'nk-input nk-input-compact',
        style: 'width:50px;',
        value: item.sets,
        'aria-label': `Exercise ${idx + 1} sets`,
        onInput: (e) => {
          item.sets = e.target.value === '' ? '' : Number(e.target.value);
        },
      }),
      el('span', { className: 'nk-text-xs nk-muted' }, '×'),
      el('input', {
        type: 'number',
        min: 1,
        max: 100,
        className: 'nk-input nk-input-compact',
        style: 'width:56px;',
        value: item.reps,
        'aria-label': `Exercise ${idx + 1} reps`,
        onInput: (e) => {
          item.reps = e.target.value === '' ? '' : Number(e.target.value);
        },
      }),
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-ghost nk-btn-icon',
          'aria-label': `Move exercise ${idx + 1} up`,
          disabled: idx === 0,
          onClick: () => onMove(idx, 'up'),
        },
        '↑',
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-ghost nk-btn-icon',
          'aria-label': `Move exercise ${idx + 1} down`,
          disabled: idx === total - 1,
          onClick: () => onMove(idx, 'down'),
        },
        '↓',
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'nk-btn nk-btn-ghost nk-btn-icon',
          'aria-label': `Remove exercise ${idx + 1}`,
          disabled: total <= 1,
          onClick: () => onRemove(idx),
        },
        '×',
      ),
    ),
  );
  return row;
}

function buildDraftConflictBanner({ existingTitle, message, busy, onForceStart, onResume, onCancel }) {
  return el(
    'div',
    { className: 'nk-banner nk-banner-warning nk-stack-sm' },
    el('div', { className: 'nk-strong nk-text-xs', style: 'color:var(--warning);' }, `Unfinished workout in progress: "${existingTitle}"`),
    el('p', { className: 'nk-text-xs', style: 'margin:0;' }, message),
    el(
      'div',
      { className: 'nk-row nk-wrap' },
      el('button', { type: 'button', className: 'nk-btn nk-btn-primary nk-btn-sm', disabled: busy, onClick: onForceStart }, busy ? 'Starting…' : 'Discard old & start this'),
      el('button', { type: 'button', className: 'nk-btn nk-btn-sm', disabled: busy, onClick: onResume }, 'Resume old draft'),
      el('button', { type: 'button', className: 'nk-btn nk-btn-ghost nk-btn-sm', disabled: busy, onClick: onCancel }, 'Cancel'),
    ),
  );
}

function renderPlanBuilder(container, result, host, onTransition) {
  let stopped = false;
  let unsubMode = () => {};
  let unsubTap = () => {};

  const cleanup = () => {
    stopped = true;
    unsubMode();
    unsubTap();
  };

  const transition = (nextResult) => {
    if (typeof onTransition === 'function') {
      onTransition(nextResult);
    } else {
      cleanup();
      if (nextResult?.widget === 'workout-template' || nextResult?.widget === 'workout-plans') {
        renderWorkoutPlans(container, nextResult, host);
      } else {
        renderWorkoutSession(container, nextResult, host);
      }
    }
  };

  let savedId = null;
  const recordId = result?.record_id;
  const plan = clonePlan(result?.payload);
  if (plan.items.length === 0) {
    plan.items.push({ _lid: makeUuid(), ex: '', sets: 3, reps: 8 });
  }

  let discarded = false;
  let deleted = false;
  let confirmDelete = false;
  let deleting = false;
  let busy = false;
  let statusMsg = '';
  let statusIsError = false;
  let conflictData = null;

  const dragState = {
    dragIndex: null,
    lastPointerTarget: null,
    clearHighlights: () => {
      for (const node of container.querySelectorAll('.drag-over')) node.classList.remove('drag-over');
    },
    onDrop: (from, to) => {
      plan.items = reorderPlanItems(plan.items, from, to);
      renderView();
    },
  };

  async function savePlan({ startAfter = false } = {}) {
    if (busy) return;
    if (!isPlanValid(plan)) {
      statusMsg = 'Fill in the plan name, exercise names, sets (1–20), and reps (1–100).';
      statusIsError = true;
      renderView();
      return;
    }

    const isUpdate = Boolean(savedId);
    busy = true;
    confirmDelete = false;
    statusMsg = '';
    statusIsError = false;
    conflictData = null;
    renderView();

    try {
      const saved = isUpdate
        ? await host.call('update_workout_plan', buildPlanUpdateArgs(savedId, plan))
        : await host.call('save_workout_plan', {
            record_id: recordId,
            plan: buildPlanPayload(plan),
          });
      if (stopped) return;
      savedId = saved?.id || savedId || recordId;
      plan.name = saved?.name || plan.name;
      void host.pushModelContext?.(
        `User ${isUpdate ? 'updated' : 'saved'} workout plan "${plan.name}" (${savedId}).`,
      );

      if (!startAfter) {
        busy = false;
        statusMsg = isUpdate ? `Updated "${plan.name}" in place.` : `Saved "${plan.name}" to NoriKori.`;
        statusIsError = false;
        renderView();
        return;
      }

      const started = await host.call('start_workout_plan', {
        plan_id: savedId,
        replace_existing: false,
      });
      if (stopped) return;
      if (hasDraftConflict(started)) {
        busy = false;
        conflictData = {
          existing: started.draft_conflict.existing,
          requested_plan_id: savedId,
          requested_name: plan.name,
        };
        renderView();
        return;
      }
      transition(started);
    } catch (err) {
      if (stopped) return;
      busy = false;
      statusMsg = err?.message || 'Save unconfirmed. You can retry from this card.';
      statusIsError = true;
      renderView();
    }
  }

  async function forceStartAfterConflict() {
    if (busy || !conflictData) return;
    busy = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const started = await host.call('start_workout_plan', {
        plan_id: conflictData.requested_plan_id,
        replace_existing: true,
      });
      if (!stopped) transition(started);
    } catch (err) {
      if (stopped) return;
      busy = false;
      statusMsg = err?.message || 'Could not start workout. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  async function deleteTemplateInBuilder() {
    if (busy || !savedId) return;
    busy = true;
    deleting = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const res = await host.call('delete_workout_plan', { plan_id: savedId });
      if (stopped) return;
      if (res?.deleted === false) {
        throw new Error('Could not delete workout template.');
      }
      const deletedId = savedId;
      deleted = true;
      confirmDelete = false;
      busy = false;
      deleting = false;
      void host.pushModelContext?.(`Deleted workout template "${plan.name || 'Workout Plan'}" (${deletedId}) from NoriKori.`);
      renderView();
    } catch (err) {
      if (stopped) return;
      busy = false;
      deleting = false;
      statusMsg = err?.message || 'Could not delete workout template. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  function renderView() {
    if (stopped) return;
    unsubTap();

    const isFs = host.getDisplayMode() === 'fullscreen';

    if (deleted) {
      const title = plan.name || 'Workout Plan';
      const deletedInner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-muted' }, 'Deleted')),
        el('p', { className: 'nk-strong', style: 'margin:0;' }, 'Template deleted from NoriKori'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, `"${title}" was permanently removed from your workout library.`),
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

    if (discarded) {
      const discardedInner = el(
        'div',
        { className: 'nk-pad-lg nk-stack-sm' },
        el('div', null, el('span', { className: 'nk-pill nk-pill-muted' }, 'Discarded')),
        el('p', { className: 'nk-strong', style: 'margin:0;' }, 'Plan closed without saving'),
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-sm',
            onClick: () => {
              discarded = false;
              renderView();
            },
          },
          'Restore draft',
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
              el('h2', { className: 'nk-fs-title' }, 'Workout Plan'),
            ),
            el('div', { className: 'nk-fs-main' }, el('div', { className: 'nk-fs-content' }, discardedInner)),
          )
        : el('section', { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } }, discardedInner);

      if (!isFs) unsubTap = host.bindTapToFullscreen(card);
      preserveScroll(container, () => container.replaceChildren(card));
      return;
    }

    const conflictBanner = conflictData
      ? buildDraftConflictBanner({
          existingTitle: conflictData.existing?.payload?.title || 'Active workout',
          message: `Plan "${conflictData.requested_name}" is saved. Discard the old unfinished draft and start this one, or resume your existing draft?`,
          busy,
          onForceStart: () => void forceStartAfterConflict(),
          onResume: () => transition(conflictData.existing),
          onCancel: () => {
            conflictData = null;
            renderView();
          },
        })
      : null;

    const statusBanner = statusMsg
      ? el('div', { className: `nk-banner ${statusIsError ? 'nk-banner-danger' : ''} nk-text-xs`, role: 'status' }, statusMsg)
      : null;

    const bodyContent = el(
      'div',
      { className: `${isFs ? 'nk-fs-content ' : ''}nk-stack` },
      conflictBanner,
      statusBanner,
      el(
        'div',
        { className: 'nk-stack-xs' },
        el('input', {
          type: 'text',
          className: 'nk-input',
          style: 'font-weight:700;',
          value: plan.name,
          placeholder: 'Plan name…',
          required: true,
          maxLength: 120,
          'aria-label': 'Plan name',
          onInput: (e) => {
            plan.name = e.target.value;
          },
        }),
        el('input', {
          type: 'text',
          className: 'nk-input',
          value: plan.description || '',
          placeholder: 'Notes (optional)…',
          maxLength: 500,
          'aria-label': 'Plan notes',
          onInput: (e) => {
            plan.description = e.target.value;
          },
        }),
      ),
      el(
        'div',
        { className: 'nk-stack-xs' },
        ...plan.items.map((item, idx) =>
          buildPlanItemEditorRow(item, idx, plan.items.length, {
            nameDataset: 'planItemName',
            dragState,
            onMove: (i, dir) => {
              plan.items = reorderPlanItems(plan.items, i, dir);
              renderView();
            },
            onRemove: (i) => {
              if (plan.items.length <= 1) return;
              plan.items.splice(i, 1);
              renderView();
            },
          }),
        ),
      ),
      el(
        'div',
        { className: 'nk-row nk-wrap' },
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn',
            disabled: busy || plan.items.length >= 20,
            onClick: () => {
              if (plan.items.length >= 20) return;
              const newItem = { _lid: makeUuid(), ex: '', sets: 3, reps: 8 };
              plan.items.push(newItem);
              renderView();
              const inp = container.querySelector(`[data-plan-item-name="${newItem._lid}"]`);
              inp?.focus?.({ preventScroll: true });
              nudgeDownIntoView(inp?.closest?.('.nk-ex-card') ?? inp, 72);
            },
          },
          '+ Add exercise',
        ),
      ),
      el(
        'div',
        { className: 'nk-row nk-wrap' },
        el('button', { type: 'button', className: 'nk-btn', disabled: busy, onClick: () => void savePlan({ startAfter: false }) }, savedId ? 'Update template' : 'Save template'),
        el('button', { type: 'button', className: 'nk-btn nk-btn-primary nk-flex-1', disabled: busy, onClick: () => void savePlan({ startAfter: true }) }, busy ? 'Starting…' : 'Save & Start →'),
        savedId && !confirmDelete
          ? el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-ghost nk-btn-sm',
                style: 'color:var(--negative-text);',
                disabled: busy,
                dataset: { action: 'delete-template' },
                onClick: () => {
                  confirmDelete = true;
                  statusMsg = '';
                  statusIsError = false;
                  renderView();
                },
              },
              'Delete template',
            )
          : null,
      ),
      savedId && confirmDelete
        ? buildConfirmDeleteBar({
            message: `Delete template "${plan.name || 'Workout Plan'}"?`,
            busy: deleting,
            dataset: { confirmDeleteTemplate: '' },
            confirmDataset: { action: 'confirm-delete-template' },
            cancelDataset: { action: 'cancel-delete-template' },
            onConfirm: () => void deleteTemplateInBuilder(),
            onCancel: () => {
              confirmDelete = false;
              renderView();
            },
          })
        : null,
    );

    const discardBtn = !savedId
      ? el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-ghost nk-btn-icon',
            title: 'Discard without saving',
            'aria-label': 'Discard without saving',
            disabled: busy,
            onClick: () => {
              discarded = true;
              void host.pushModelContext?.(`User closed unsaved workout plan "${plan.name || 'Plan'}" without saving.`);
              renderView();
            },
          },
          '×',
        )
      : null;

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
                { className: 'nk-row-sm nk-min-0 nk-flex-1' },
                el('h2', { className: 'nk-fs-title nk-truncate' }, plan.name || 'Workout Plan'),
                savedId ? el('span', { className: 'nk-pill nk-pill-saved' }, '✓ Saved') : null,
              ),
            ),
            discardBtn,
          ),
          el('div', { className: 'nk-fs-main', dataset: { scrollKey: 'fs-plan-builder' } }, bodyContent),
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
              el('div', { className: 'nk-row-sm nk-wrap' }, el('span', { className: 'nk-pill nk-pill-fitness' }, 'Workout Plan'), savedId ? el('span', { className: 'nk-pill nk-pill-saved' }, '✓ Saved') : null),
              el('h3', { className: 'nk-card-title' }, plan.name || 'Workout Plan'),
            ),
            discardBtn,
          ),
          el('div', { className: 'nk-pad' }, bodyContent),
        );

    if (!isFs) unsubTap = host.bindTapToFullscreen(card);
    preserveScroll(container, () => container.replaceChildren(card));
  }

  unsubMode = host.onDisplayModeChange(() => renderView());
  renderView();
  return cleanup;
}

function renderTemplateBrowser(container, result, host, onTransition) {
  let stopped = false;
  let unsubMode = () => {};
  let unsubTap = () => {};

  const cleanup = () => {
    stopped = true;
    unsubMode();
    unsubTap();
  };

  const transition = (nextResult) => {
    if (typeof onTransition === 'function') {
      onTransition(nextResult);
    } else {
      cleanup();
      if (nextResult?.widget === 'workout-template' || nextResult?.widget === 'workout-plans') {
        renderWorkoutPlans(container, nextResult, host);
      } else {
        renderWorkoutSession(container, nextResult, host);
      }
    }
  };

  const records = (Array.isArray(result?.records) ? result.records : []).map(clonePlan);
  let nextOffset = result?.next_offset ?? null;
  let activeDraft = result?.active_draft ?? null;
  let selectedId = records[0]?.id ?? null;
  let editingPlanId = null;
  let editDraft = null;
  let confirmDeletePlanId = null;
  let deleting = false;
  let pendingStartPlanId = null;
  let conflictExisting = null;
  let busy = false;
  let loadingMore = false;
  let statusMsg = '';
  let statusIsError = false;

  const getSelected = () => records.find((p) => p.id === selectedId) || records[0] || null;

  async function resumeActiveDraft() {
    if (busy) return;
    if (conflictExisting) {
      transition(conflictExisting);
      return;
    }
    busy = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const card = await host.call('resume_workout_session', {});
      if (!stopped) transition(card);
    } catch (err) {
      if (stopped) return;
      busy = false;
      activeDraft = null;
      pendingStartPlanId = null;
      conflictExisting = null;
      statusMsg = err?.message || 'No active draft found.';
      statusIsError = true;
      renderView();
    }
  }

  async function startPlan(plan, { replaceExisting = false } = {}) {
    if (!plan || busy) return;
    if (!replaceExisting && activeDraft) {
      pendingStartPlanId = plan.id;
      conflictExisting = null;
      statusMsg = '';
      renderView();
      return;
    }

    busy = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const res = await host.call('start_workout_plan', {
        plan_id: plan.id,
        replace_existing: replaceExisting,
      });
      if (stopped) return;
      if (hasDraftConflict(res)) {
        busy = false;
        pendingStartPlanId = plan.id;
        conflictExisting = res.draft_conflict.existing;
        activeDraft = {
          id: res.draft_conflict.existing?.record_id,
          title: res.draft_conflict.existing?.payload?.title || 'Active workout',
        };
        renderView();
        return;
      }
      transition(res);
    } catch (err) {
      if (stopped) return;
      busy = false;
      statusMsg = err?.message || 'Could not start workout plan. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  async function savePlanInPlace(planId) {
    if (busy || !editDraft) return;
    if (!isPlanValid(editDraft)) {
      statusMsg = 'Fill in the plan name, exercise names, sets (1–20), and reps (1–100).';
      statusIsError = true;
      renderView();
      return;
    }

    busy = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const args = buildPlanUpdateArgs(planId, editDraft);
      const updated = await host.call('update_workout_plan', args);
      if (stopped) return;
      const idx = records.findIndex((p) => p.id === planId);
      if (idx >= 0) {
        records[idx] = {
          ...records[idx],
          name: updated?.name || args.plan.name,
          description: args.plan.description,
          items: args.plan.items.map((item) => ({ ...item, _lid: makeUuid() })),
        };
      }
      editingPlanId = null;
      editDraft = null;
      busy = false;
      statusMsg = `Updated "${args.plan.name}" in place.`;
      statusIsError = false;
      void host.pushModelContext?.(`User updated saved plan "${args.plan.name}" (${planId}) in place.`);
      renderView();
    } catch (err) {
      if (stopped) return;
      busy = false;
      statusMsg = err?.message || 'Could not update plan. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  async function deletePlanInBrowser(plan) {
    if (!plan || busy) return;
    busy = true;
    deleting = true;
    statusMsg = '';
    statusIsError = false;
    renderView();
    try {
      const res = await host.call('delete_workout_plan', { plan_id: plan.id });
      if (stopped) return;
      if (res?.deleted === false) {
        throw new Error('Could not delete workout plan.');
      }
      const idx = records.findIndex((p) => p.id === plan.id);
      if (idx >= 0) records.splice(idx, 1);
      editingPlanId = null;
      editDraft = null;
      confirmDeletePlanId = null;
      pendingStartPlanId = null;
      conflictExisting = null;
      const nextPlan = records[idx] || records[idx - 1] || records[0] || null;
      selectedId = nextPlan?.id ?? null;
      busy = false;
      deleting = false;
      statusMsg = `Deleted "${plan.name}".`;
      statusIsError = false;
      void host.pushModelContext?.(`Deleted workout plan "${plan.name}" (${plan.id}) from NoriKori.`);
      renderView();
    } catch (err) {
      if (stopped) return;
      busy = false;
      deleting = false;
      statusMsg = err?.message || 'Could not delete workout plan. Try again.';
      statusIsError = true;
      renderView();
    }
  }

  async function loadMorePlans() {
    if (loadingMore || nextOffset == null) return;
    loadingMore = true;
    renderView();
    try {
      const more = await host.call('list_workout_plans', { offset: nextOffset });
      if (stopped) return;
      const existingIds = new Set(records.map((r) => r.id));
      for (const item of more?.records || []) {
        if (!existingIds.has(item.id)) records.push(clonePlan(item));
      }
      nextOffset = more?.next_offset ?? null;
      if (more?.active_draft !== undefined) activeDraft = more.active_draft;
    } catch (err) {
      if (!stopped) {
        statusMsg = err?.message || 'Could not load more plans.';
        statusIsError = true;
      }
    } finally {
      loadingMore = false;
      if (!stopped) renderView();
    }
  }

  function renderView() {
    if (stopped) return;
    unsubTap();

    const isFs = host.getDisplayMode() === 'fullscreen';
    const selected = getSelected();
    const showConflictBanner = Boolean(selected && pendingStartPlanId === selected.id && activeDraft);

    const activeDraftNotice =
      activeDraft && !showConflictBanner
        ? el(
            'div',
            { className: 'nk-banner nk-between nk-wrap' },
            el('div', { className: 'nk-text-xs' }, el('strong', null, `Active workout: "${activeDraft.title}"`), el('span', { className: 'nk-muted', style: 'margin-left:6px;' }, 'In progress')),
            el('button', { type: 'button', className: 'nk-btn nk-btn-sm', disabled: busy, onClick: () => void resumeActiveDraft() }, 'Resume →'),
          )
        : null;

    const statusBanner = statusMsg
      ? el('div', { className: `nk-banner ${statusIsError ? 'nk-banner-danger' : ''} nk-text-xs`, role: 'status' }, statusMsg)
      : null;

    let bodyNode;
    if (!selected) {
      bodyNode = el(
        'div',
        { className: `${isFs ? 'nk-fs-content ' : ''}nk-stack-sm` },
        activeDraftNotice,
        statusBanner,
        el('p', { className: 'nk-strong', style: 'margin:0;' }, 'No saved workout plans yet'),
        el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, 'Pick your exercises and sets. Nothing is saved until you choose Save template.'),
        el(
          'button',
          {
            type: 'button',
            className: 'nk-btn nk-btn-primary',
            dataset: { action: 'create-workout-plan' },
            disabled: busy,
            onClick: async () => {
              if (busy) return;
              busy = true;
              statusMsg = '';
              renderView();
              try {
                const card = await host.call('show_workout_template', {});
                if (!stopped) transition(card);
              } catch (err) {
                if (stopped) return;
                busy = false;
                statusMsg = err?.message || 'Could not open a new plan.';
                statusIsError = true;
                renderView();
              }
            },
          },
          'Create a workout plan',
        ),
      );
    } else {
      const isEditing = editingPlanId === selected.id && editDraft;
      const displayed = isEditing ? editDraft : selected;

      const conflictBanner = showConflictBanner
        ? buildDraftConflictBanner({
            existingTitle: activeDraft.title,
            message: `Start "${selected.name}" cleanly or resume your previous draft?`,
            busy,
            onForceStart: () => void startPlan(selected, { replaceExisting: true }),
            onResume: () => void resumeActiveDraft(),
            onCancel: () => {
              pendingStartPlanId = null;
              conflictExisting = null;
              renderView();
            },
          })
        : null;

      const planListCol = el(
        'div',
        { className: 'nk-stack-xs' },
        ...records.map((tpl) => {
          const active = tpl.id === selected.id;
          const sched = formatSchedule(tpl.schedule);
          return el(
            'button',
            {
              type: 'button',
              className: `nk-tpl-item${active ? ' active' : ''}`,
              onClick: () => {
                selectedId = tpl.id;
                editingPlanId = null;
                editDraft = null;
                confirmDeletePlanId = null;
                pendingStartPlanId = null;
                conflictExisting = null;
                statusMsg = '';
                renderView();
              },
            },
            el('div', { className: 'nk-between' }, el('span', { className: 'nk-strong nk-text-sm' }, tpl.name), el('span', { className: 'nk-pill nk-pill-muted' }, String(tpl.items.length))),
            sched ? el('div', { className: 'nk-text-xs nk-muted', style: 'margin-top:2px;' }, sched) : null,
          );
        }),
        nextOffset != null
          ? el('button', { type: 'button', className: 'nk-btn nk-btn-sm nk-btn-full', disabled: loadingMore, onClick: () => void loadMorePlans() }, loadingMore ? 'Loading…' : 'Load more plans')
          : null,
      );

      const schedStr = formatSchedule(selected.schedule);
      const subtitleParts = [schedStr, displayed.description].filter(Boolean);

      const inspectorHeader = el(
        'div',
        { className: 'nk-between nk-wrap' },
        el(
          'div',
          { className: 'nk-min-0 nk-flex-1 nk-stack-xs' },
          isEditing
            ? el('input', {
                type: 'text',
                className: 'nk-input',
                style: 'font-weight:700;',
                value: displayed.name,
                placeholder: 'Plan name…',
                required: true,
                maxLength: 120,
                'aria-label': 'Plan name',
                onInput: (e) => {
                  displayed.name = e.target.value;
                },
              })
            : el('h3', { className: 'nk-card-title' }, displayed.name),
          isEditing
            ? el('input', {
                type: 'text',
                className: 'nk-input',
                value: displayed.description || '',
                placeholder: 'Notes (optional)…',
                maxLength: 500,
                'aria-label': 'Plan notes',
                onInput: (e) => {
                  displayed.description = e.target.value;
                },
              })
            : subtitleParts.length
              ? el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, subtitleParts.join(' · '))
              : null,
        ),
        el(
          'div',
          { className: 'nk-row-sm nk-shrink-0' },
          isEditing
            ? [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'nk-btn nk-btn-primary nk-btn-sm',
                    style: '--nk-action:var(--edition-success);',
                    disabled: busy,
                    onClick: () => void savePlanInPlace(selected.id),
                  },
                  busy ? 'Saving…' : 'Save in place',
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'nk-btn nk-btn-ghost nk-btn-sm',
                    disabled: busy,
                    onClick: () => {
                      editingPlanId = null;
                      editDraft = null;
                      statusMsg = '';
                      renderView();
                    },
                  },
                  'Cancel',
                ),
              ]
            : [
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'nk-btn nk-btn-sm',
                    disabled: busy,
                    onClick: () => {
                      editingPlanId = selected.id;
                      editDraft = clonePlan(selected);
                      confirmDeletePlanId = null;
                      pendingStartPlanId = null;
                      conflictExisting = null;
                      statusMsg = '';
                      renderView();
                    },
                  },
                  '✎ Edit',
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'nk-btn nk-btn-ghost nk-btn-sm',
                    style: 'color:var(--negative-text);',
                    disabled: busy,
                    dataset: { action: 'delete-plan' },
                    onClick: () => {
                      confirmDeletePlanId = selected.id;
                      pendingStartPlanId = null;
                      conflictExisting = null;
                      statusMsg = '';
                      statusIsError = false;
                      renderView();
                    },
                  },
                  'Delete',
                ),
              ],
        ),
      );

      const deleteConfirmBanner =
        !isEditing && confirmDeletePlanId === selected.id
          ? buildConfirmDeleteBar({
              message: `Delete template "${selected.name}"?`,
              busy: deleting,
              dataset: { confirmDeletePlan: selected.id },
              confirmDataset: { action: 'confirm-delete-plan' },
              cancelDataset: { action: 'cancel-delete-plan' },
              onConfirm: () => void deletePlanInBrowser(selected),
              onCancel: () => {
                confirmDeletePlanId = null;
                renderView();
              },
            })
          : null;

      const itemsList = el(
        'div',
        { className: 'nk-stack-xs' },
        ...displayed.items.map((item, idx) =>
          isEditing
            ? buildPlanItemEditorRow(item, idx, displayed.items.length, {
                nameDataset: 'editTplItemName',
                onMove: (i, dir) => {
                  editDraft.items = reorderPlanItems(editDraft.items, i, dir);
                  renderView();
                },
                onRemove: (i) => {
                  if (editDraft.items.length <= 1) return;
                  editDraft.items.splice(i, 1);
                  renderView();
                },
              })
            : el(
                'div',
                { className: 'nk-ex-card nk-between', style: 'padding:9px 11px;' },
                el('span', { className: 'nk-strong nk-text-sm' }, `${idx + 1}. ${item.ex}`),
                el('span', { className: 'nk-pill nk-pill-muted' }, `${item.sets} × ${item.reps} reps`),
              ),
        ),
      );

      const editFooter = isEditing
        ? el(
            'div',
            { className: 'nk-stack-xs' },
            el(
              'button',
              {
                type: 'button',
                className: 'nk-btn nk-btn-sm',
                disabled: busy || displayed.items.length >= 20,
                onClick: () => {
                  if (displayed.items.length >= 20) return;
                  const newItem = { _lid: makeUuid(), ex: '', sets: 3, reps: 8 };
                  editDraft.items.push(newItem);
                  renderView();
                  const inp = container.querySelector(`[data-edit-tpl-item-name="${newItem._lid}"]`);
                  inp?.focus?.({ preventScroll: true });
                  nudgeDownIntoView(inp?.closest?.('.nk-ex-card') ?? inp, 72);
                },
              },
              '+ Add exercise',
            ),
            el('p', { className: 'nk-text-xs nk-muted', style: 'margin:0;' }, 'Updates this saved plan directly — no duplicate copy.'),
          )
        : el(
            'button',
            {
              type: 'button',
              className: 'nk-btn nk-btn-primary nk-btn-full',
              disabled: busy,
              onClick: () => void startPlan(selected, { replaceExisting: false }),
            },
            busy ? 'Starting…' : `Start "${selected.name}" →`,
          );

      bodyNode = el(
        'div',
        { className: `${isFs ? 'nk-fs-content-wide ' : ''}nk-stack` },
        activeDraftNotice,
        statusBanner,
        el('div', { className: 'nk-tpl-grid' }, planListCol, el('div', { className: 'nk-stack' }, conflictBanner, inspectorHeader, deleteConfirmBanner, itemsList, editFooter)),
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
              'div',
              { className: 'nk-row nk-flex-1' },
              el('button', { type: 'button', className: 'nk-btn nk-btn-ghost nk-btn-icon', 'aria-label': 'Exit expanded view', onClick: () => host.exitFullscreen() }, '‹'),
              el('h2', { className: 'nk-fs-title' }, 'Saved Workout Library'),
            ),
          ),
          el('div', { className: 'nk-fs-main', dataset: { scrollKey: 'fs-tpl' } }, bodyNode),
        )
      : el(
          'section',
          { className: 'nk-card nk-tappable-widget', dataset: { pillar: 'fitness' } },
          el(
            'div',
            { className: 'nk-card-header' },
            el('div', { className: 'nk-stack-xs' }, el('span', { className: 'nk-pill nk-pill-fitness' }, `Saved Plans (${records.length})`), el('h3', { className: 'nk-card-title' }, 'Workout Library')),
          ),
          el('div', { className: 'nk-pad' }, bodyNode),
        );

    if (!isFs) unsubTap = host.bindTapToFullscreen(card);
    preserveScroll(container, () => container.replaceChildren(card));
  }

  unsubMode = host.onDisplayModeChange(() => renderView());
  renderView();
  return cleanup;
}

/**
 * Render either the Template Browser (`workout-plans`) or Plan Builder (`workout-template`),
 * handling in-place plan edits, draft conflicts, and smooth transition into Active Workout.
 */
export function renderWorkoutPlans(container, result, host, onTransition) {
  if (result?.widget === 'workout-template') {
    return renderPlanBuilder(container, result, host, onTransition);
  }
  return renderTemplateBrowser(container, result, host, onTransition);
}
