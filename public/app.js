/* global fetch */

const $ = (selector) => document.querySelector(selector);

const els = {
  connBadge: $('#connBadge'),
  connLabel: $('#connLabel'),
  pageSub: $('#pageSub'),
  refreshBtn: $('#refreshBtn'),
  discoverBtn: $('#discoverBtn'),
  entryCount: $('#entryCount'),
  sourceLabel: $('#sourceLabel'),
  searchInput: $('#searchInput'),
  statusChips: $('#statusChips'),
  categoryFilter: $('#categoryFilter'),
  sortSelect: $('#sortSelect'),
  selectAllBtn: $('#selectAllBtn'),
  selectionBar: $('#selectionBar'),
  selectionCount: $('#selectionCount'),
  updateProgress: $('#updateProgress'),
  updateDetailsBtn: $('#updateDetailsBtn'),
  clearSelectionBtn: $('#clearSelectionBtn'),
  warnings: $('#warnings'),
  tableWrap: $('#tableWrap'),
  entriesTable: $('#entriesTable'),
  entriesBody: $('#entriesBody'),
  entriesEmpty: $('#entriesEmpty'),
  entriesError: $('#entriesError'),
  entriesErrorCopy: $('#entriesErrorCopy'),
  clearFilters: $('#clearFilters'),
  retryBtn: $('#retryBtn'),
  rowRange: $('#rowRange'),
  pageLabel: $('#pageLabel'),
  prevPage: $('#prevPage'),
  nextPage: $('#nextPage'),
  statsScope: $('#statsScope'),
  kpis: $('#kpis'),
  monthChart: $('#monthChart'),
  categoryChart: $('#categoryChart'),
  categoryHeading: $('#categoryHeading'),
  catNote: $('#catNote'),
  topSignups: $('#topSignups'),
  dueList: $('#dueList'),
  dueMonthLabel: $('#dueMonthLabel'),
  statsFoot: $('#statsFoot'),
  drawerScrim: $('#drawerScrim'),
  detailDrawer: $('#detailDrawer'),
  closeDrawer: $('#closeDrawer'),
  drawerBody: $('#drawerBody'),
  drawerLink: $('#drawerLink'),
  copyEntry: $('#copyEntry'),
  contextMenu: $('#contextMenu'),
  contextTitle: $('#contextTitle'),
  contextEdit: $('#contextEdit'),
  contextDelete: $('#contextDelete'),
  editScrim: $('#editScrim'),
  editModal: $('#editModal'),
  closeEdit: $('#closeEdit'),
  editForm: $('#editForm'),
  editName: $('#editName'),
  editMoney: $('#editMoney'),
  editUrl: $('#editUrl'),
  editOpens: $('#editOpens'),
  editDeadline: $('#editDeadline'),
  editDescription: $('#editDescription'),
  editTags: $('#editTags'),
  cancelEdit: $('#cancelEdit'),
  saveEdit: $('#saveEdit'),
  modalScrim: $('#modalScrim'),
  discoverModal: $('#discoverModal'),
  closeDiscover: $('#closeDiscover'),
  discoverForm: $('#discoverForm'),
  discoverQuery: $('#discoverQuery'),
  discoverSubmit: $('#discoverSubmit'),
  useLlm: $('#useLlm'),
  integrationChips: $('#integrationChips'),
  discoverNote: $('#discoverNote'),
  discoverResults: $('#discoverResults'),
  discoverPanel: $('#discoverPanel'),
  panelDiscoverForm: $('#panelDiscoverForm'),
  panelDiscoverQuery: $('#panelDiscoverQuery'),
  panelDiscoverSubmit: $('#panelDiscoverSubmit'),
  panelDiscoverResults: $('#panelDiscoverResults'),
  panelDiscoverNote: $('#panelDiscoverNote'),
  panelIntegrationChips: $('#panelIntegrationChips'),
  panelPresets: $('#panelPresets'),
  toasts: $('#toasts'),
  clock: $('#clock'),
  statusLine: $('#statusLine'),
};

const state = {
  entries: [],
  filtered: [],
  stats: null,
  status: null,
  integrations: null,
  query: '',
  statusFilter: 'all',
  category: 'all',
  sort: 'deadline',
  page: 1,
  pageSize: 50,
  selected: null,
  selection: new Set(),
  contextEntry: null,
  editEntry: null,
  updating: false,
  panelHasResults: false,
  previousFocus: null,
  loading: true,
};

const intFormatter = new Intl.NumberFormat('en-US');
const moneyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

/* -------------------------------------------------------------------------- */
/* Tiny DOM helpers                                                           */
/* -------------------------------------------------------------------------- */

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class' || key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'style' && typeof value === 'string') node.setAttribute('style', value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'on') {
      for (const [event, handler] of Object.entries(value)) node.addEventListener(event, handler);
    } else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }

  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  return node;
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                 */
/* -------------------------------------------------------------------------- */

function formatInt(value) {
  return intFormatter.format(Number(value) || 0);
}

function formatMoney(value) {
  return Number.isFinite(value) ? moneyFormatter.format(value) : '—';
}

function formatMoneyCompact(value) {
  if (!Number.isFinite(value) || value <= 0) return '$0';
  if (value >= 1_000_000) {
    const text = (value / 1_000_000).toFixed(2).replace(/\.?0+$/, '');
    return `$${text}M`;
  }
  if (value >= 10_000) return `$${Math.round(value / 1_000)}K`;
  if (value >= 1_000) {
    const text = (value / 1_000).toFixed(1).replace(/\.0$/, '');
    return `$${text}K`;
  }
  return `$${Math.round(value)}`;
}

function parseDateOnly(iso) {
  return new Date(`${iso}T00:00:00`);
}

function formatDate(iso, withYear = true) {
  if (!iso) return '—';
  const options = { month: 'short', day: 'numeric' };
  if (withYear) options.year = 'numeric';
  return parseDateOnly(iso).toLocaleDateString('en-US', options);
}

function formatTime(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function monthName(iso) {
  if (!iso) return '';
  return parseDateOnly(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function statusInfo(status) {
  const map = {
    open: { label: 'Open', className: 'pill--open' },
    soon: { label: 'Due soon', className: 'pill--soon' },
    upcoming: { label: 'Upcoming', className: 'pill--upcoming' },
    closed: { label: 'Closed', className: 'pill--closed' },
  };
  return map[status] ?? { label: 'Unknown', className: 'pill--unknown' };
}

function deadlineMeta(entry) {
  if (!entry.deadlineDate) {
    return { text: entry.deadline || 'No deadline', className: '' };
  }
  const days = entry.daysUntil;
  if (days === null || days === undefined) return { text: formatDate(entry.deadlineDate), className: '' };
  if (days < 0) return { text: `Ended ${Math.abs(days)}d ago`, className: 'is-past' };
  if (days === 0) return { text: 'Due today', className: 'is-urgent' };
  if (days === 1) return { text: 'Due tomorrow', className: 'is-urgent' };
  return { text: `${days}d left`, className: days <= 14 ? 'is-urgent' : '' };
}

function externalUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function hostLabel(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return value;
  }
}

function awardMatchKey(name) {
  return String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/s$/, '');
}

/* -------------------------------------------------------------------------- */
/* API                                                                        */
/* -------------------------------------------------------------------------- */

async function api(path, options = {}) {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
    ...options,
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = new Error(payload?.error?.message || `Request failed (${response.status}).`);
    error.code = payload?.error?.code;
    error.status = response.status;
    throw error;
  }

  return payload;
}

/* -------------------------------------------------------------------------- */
/* Loading                                                                    */
/* -------------------------------------------------------------------------- */

async function loadAll({ silent = false } = {}) {
  if (!silent) setLoadingState();
  state.previousFocus = document.activeElement;

  const [entriesResult, statsResult, statusResult] = await Promise.allSettled([
    api('/api/entries'),
    api('/api/stats'),
    api('/api/status'),
  ]);

  if (statusResult.status === 'fulfilled') applyStatus(statusResult.value);

  if (entriesResult.status === 'fulfilled' && statsResult.status === 'fulfilled') {
    state.entries = entriesResult.value.entries ?? [];
    state.stats = statsResult.value;
    state.loading = false;
    els.entriesError.hidden = true;
    pruneSelection();
    updateCategories();
    renderStats();
    applyFilters();
    setLoadedState();
  } else {
    const error =
      entriesResult.status === 'rejected'
        ? entriesResult.reason
        : statsResult.status === 'rejected'
          ? statsResult.reason
          : new Error('Could not load data.');
    state.loading = false;
    showEntriesError(error);
  }
}

async function reloadEntries() {
  const [entriesResult, statsResult] = await Promise.allSettled([api('/api/entries'), api('/api/stats')]);
  if (entriesResult.status === 'fulfilled') {
    state.entries = entriesResult.value.entries ?? [];
    pruneSelection();
    updateCategories();
    applyFilters();
  }
  if (statsResult.status === 'fulfilled') {
    state.stats = statsResult.value;
    renderStats();
  }
}

function setLoadingState() {
  els.connBadge.className = 'conn is-loading';
  els.connLabel.textContent = 'Connecting';
  els.pageSub.textContent = 'Connecting to data source…';
  els.entryCount.textContent = '—';
  els.rowRange.textContent = 'Loading entries…';
  els.pageLabel.textContent = '—';
  els.entriesError.hidden = true;
  els.entriesEmpty.hidden = true;
  els.tableWrap.classList.remove('is-empty');
}

function setLoadedState() {
  els.refreshBtn.classList.remove('is-busy');
  els.refreshBtn.textContent = 'Refresh';
}

function showEntriesError(error) {
  state.entries = [];
  state.filtered = [];
  els.tableWrap.classList.add('is-empty');
  els.entriesEmpty.hidden = true;
  els.entriesError.hidden = false;
  els.entriesErrorCopy.textContent = error?.message || 'Unknown error.';
  els.entryCount.textContent = '—';
  els.rowRange.textContent = 'Data unavailable';
  els.pageLabel.textContent = '—';
  els.prevPage.disabled = true;
  els.nextPage.disabled = true;
  els.statsScope.textContent = 'Unavailable';
  els.statsFoot.textContent = 'Awaiting data source';
  els.connBadge.className = 'conn is-error';
  els.connLabel.textContent = 'Error';
  els.pageSub.textContent = error?.message || 'Could not reach the data source.';
}

/* -------------------------------------------------------------------------- */
/* Status                                                                     */
/* -------------------------------------------------------------------------- */

function applyStatus(status) {
  state.status = status;
  state.integrations = status.integrations ?? null;

  if (!status.connected) {
    els.connBadge.className = 'conn is-error';
    els.connLabel.textContent = 'Error';
    els.pageSub.textContent = status.error || 'Data source unavailable.';
    els.statusLine.textContent = status.error || 'Data source unavailable.';
    renderIntegrations();
    renderPanelIntegrations();
    updateSelectionUI();
    return;
  }

  const mode = status.source?.mode === 'sheets' ? 'sheets' : 'demo';
  els.connBadge.className = `conn ${mode === 'sheets' ? 'is-sheets' : 'is-demo'}`;
  els.connLabel.textContent = mode === 'sheets' ? 'Sheets live' : 'Demo data';
  els.sourceLabel.textContent = status.sheetName || (mode === 'sheets' ? 'Google Sheets' : 'Demo data');
  els.pageSub.textContent = `${status.sheetName || 'Spreadsheet'} · ${formatInt(status.total)} entries · synced ${formatTime(status.lastUpdated)}`;
  els.statusLine.textContent = [
    mode === 'sheets' ? 'Google Sheets connected' : 'Demo data',
    `Tavily ${status.integrations?.tavily ? 'on' : 'off'}`,
    status.updater?.gemma ? `Gemma ${status.updater.model}` : 'Gemma off',
    status.integrations?.llm ? `LLM ${status.integrations.llmModel}` : '',
    mode === 'demo' ? 'add credentials in .env to connect your sheet' : '',
  ]
    .filter(Boolean)
    .join(' · ');

  renderWarnings(status.warnings ?? []);
  renderIntegrations();
  renderPanelIntegrations();
  updateSelectionUI();
}

function renderWarnings(warnings) {
  els.warnings.replaceChildren(
    ...warnings.map((warning) => h('span', { class: 'warning' }, `[!] ${warning}`)),
  );
  els.warnings.hidden = warnings.length === 0;
}

/* -------------------------------------------------------------------------- */
/* Entries table                                                              */
/* -------------------------------------------------------------------------- */

function updateCategories() {
  const categories = [...new Set(state.entries.map((entry) => entry.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );

  if (state.category !== 'all' && !categories.includes(state.category)) state.category = 'all';

  const current = els.categoryFilter.value;
  els.categoryFilter.replaceChildren(
    h('option', { value: 'all' }, 'All types'),
    h('option', { value: '__osa' }, 'Old Scona picks'),
    ...categories.map((category) => h('option', { value: category }, category)),
  );
  els.categoryFilter.value =
    categories.includes(current) || current === '__osa' ? current : 'all';
  state.category = els.categoryFilter.value;
}

function applyFilters() {
  const query = state.query.trim().toLowerCase();
  let list = state.entries.slice();

  if (query) {
    list = list.filter((entry) => entry.searchText?.includes(query));
  }
  if (state.statusFilter !== 'all') {
    list = list.filter((entry) => entry.effectiveStatus === state.statusFilter);
  }
  if (state.category === '__osa') {
    list = list.filter((entry) => entry.tags?.includes('Old Scona'));
  } else if (state.category !== 'all') {
    list = list.filter((entry) => entry.category === state.category);
  }

  list.sort((a, b) => {
    if (state.sort === 'award') return (b.awardValue ?? -1) - (a.awardValue ?? -1);
    if (state.sort === 'signups') return (b.signups ?? 0) - (a.signups ?? 0);
    if (state.sort === 'name') return a.name.localeCompare(b.name);

    // Deadline order keeps actionable opportunities on top and closed ones below.
    const aClosed = a.effectiveStatus === 'closed';
    const bClosed = b.effectiveStatus === 'closed';
    if (aClosed !== bClosed) return aClosed ? 1 : -1;
    if (!a.deadlineDate) return 1;
    if (!b.deadlineDate) return -1;
    return aClosed
      ? b.deadlineDate.localeCompare(a.deadlineDate)
      : a.deadlineDate.localeCompare(b.deadlineDate);
  });

  state.filtered = list;
  const pageCount = Math.max(1, Math.ceil(list.length / state.pageSize));
  if (state.page > pageCount) state.page = pageCount;

  renderTable();
  renderFooter(pageCount);
  updateSelectionUI();
}

function tableDeadline(entry) {
  const upcoming = entry.effectiveStatus === 'upcoming' && entry.opensDate;
  if (upcoming) {
    return {
      date: `Opens ${formatDate(entry.opensDate, false)}`,
      rel: entry.deadlineDate ? `Due ${formatDate(entry.deadlineDate, false)}` : 'Deadline TBA',
      className: '',
    };
  }
  const meta = deadlineMeta(entry);
  return {
    date: entry.deadlineDate ? formatDate(entry.deadlineDate, false) : '—',
    rel: meta.text,
    className: meta.className,
  };
}

function renderTable() {
  const start = (state.page - 1) * state.pageSize;
  const rows = state.filtered.slice(start, start + state.pageSize);
  const hasError = !els.entriesError.hidden;

  els.entriesBody.replaceChildren(
    ...rows.map((entry) => {
      const selected = state.selection.has(entry.id);
      const deadlineView = tableDeadline(entry);
      const status = statusInfo(entry.effectiveStatus);

      return h(
        'tr',
        {
          tabIndex: 0,
          class: selected ? 'is-selected' : '',
          dataset: { id: entry.id },
          on: {
            click: (event) => {
              if (event.target.closest('label, input')) return;
              openEntry(entry);
            },
            contextmenu: (event) => {
              event.preventDefault();
              openContextMenu(event, entry);
            },
            keydown: (event) => {
              if (event.target instanceof HTMLInputElement) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                openEntry(entry);
              }
            },
          },
        },
        h(
          'td',
          { class: 'cell-name' },
          h(
            'div',
            { class: 'name-cell' },
            h(
              'label',
              { class: 'row-check', on: { click: (event) => event.stopPropagation() } },
              h('input', {
                type: 'checkbox',
                checked: selected,
                dataset: { id: entry.id },
                'aria-label': `Select ${entry.name}`,
                on: {
                  change: (event) => {
                    event.stopPropagation();
                    setSelection(entry.id, event.target.checked);
                  },
                },
              }),
            ),
            h(
              'div',
              { class: 'name-block' },
              h('span', { class: 'name', title: entry.name }, entry.name),
              h(
                'span',
                { class: 'sub' },
                entry.sponsor ||
                  entry.tags?.slice(1, 3).join(' · ') ||
                  '—',
              ),
            ),
          ),
        ),
        h('td', {}, h('span', { class: 'type-tag', title: entry.category }, entry.category)),
        h(
          'td',
          { class: 'num cell-award', title: entry.award || '' },
          entry.award || (entry.awardValue ? formatMoney(entry.awardValue) : '—'),
        ),
        h(
          'td',
          {},
          h(
            'span',
            { class: 'deadline' },
            h('span', { class: 'date' }, deadlineView.date),
            h('span', { class: `rel ${deadlineView.className}` }, deadlineView.rel),
          ),
        ),
        h('td', { class: 'num' }, entry.signups ? formatInt(entry.signups) : '—'),
        h(
          'td',
          {},
          h('span', { class: `pill ${status.className}` }, status.label),
        ),
      );
    }),
  );

  const isEmpty = rows.length === 0;
  els.tableWrap.classList.toggle('is-empty', isEmpty);
  els.entriesEmpty.hidden = !isEmpty || hasError;
}

/* -------------------------------------------------------------------------- */
/* Selection                                                                  */
/* -------------------------------------------------------------------------- */

function pruneSelection() {
  const ids = new Set(state.entries.map((entry) => entry.id));
  for (const id of [...state.selection]) {
    if (!ids.has(id)) state.selection.delete(id);
  }
}

function setSelection(id, checked) {
  if (checked) state.selection.add(id);
  else state.selection.delete(id);

  const row = document.querySelector(`#entriesBody tr[data-id="${CSS.escape(id)}"]`);
  row?.classList.toggle('is-selected', checked);
  updateSelectionUI();
}

function clearSelection() {
  state.selection.clear();
  renderTable();
  updateSelectionUI();
}

function toggleSelectAll() {
  if (state.updating) return;
  const allFiltered =
    state.filtered.length > 0 &&
    state.filtered.every((entry) => state.selection.has(entry.id));

  for (const entry of state.filtered) {
    if (allFiltered) state.selection.delete(entry.id);
    else state.selection.add(entry.id);
  }

  renderTable();
  updateSelectionUI();
}

function updateSelectionUI() {
  const count = state.selection.size;
  const allFiltered =
    state.filtered.length > 0 &&
    state.filtered.every((entry) => state.selection.has(entry.id));
  const updaterReady = Boolean(state.status?.updater?.ready);

  els.selectionBar.hidden = count === 0;
  els.selectionCount.textContent = `${formatInt(count)} selected`;
  els.selectAllBtn.textContent = allFiltered ? 'Clear all' : 'Select all';
  els.selectAllBtn.disabled = state.updating;
  els.clearSelectionBtn.disabled = state.updating;
  els.updateDetailsBtn.disabled = !updaterReady || state.updating;
  els.updateDetailsBtn.title = updaterReady
    ? 'Use Tavily + Gemma to refresh the selected rows'
    : 'Add TAVILY_API_KEY and GEMMA_API_KEY to .env';
  els.updateDetailsBtn.textContent = state.updating ? 'Updating…' : 'Update details';
  els.tableWrap.classList.toggle('is-updating', state.updating);
}

function renderFooter(pageCount) {
  const total = state.filtered.length;
  const start = total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
  const end = Math.min(state.page * state.pageSize, total);

  els.rowRange.textContent = total === 0 ? 'No entries match' : `Showing ${formatInt(start)}–${formatInt(end)} of ${formatInt(total)}`;
  els.pageLabel.textContent = `${state.page} / ${pageCount}`;
  els.prevPage.disabled = state.page <= 1;
  els.nextPage.disabled = state.page >= pageCount;
  els.entryCount.textContent = formatInt(state.entries.length);
}

async function updateSelectedDetails() {
  if (state.updating) return;

  const entries = state.entries.filter((entry) => state.selection.has(entry.id));
  if (entries.length === 0) return;

  if (!state.status?.updater?.ready) {
    toast('Add TAVILY_API_KEY and GEMMA_API_KEY to .env, then restart the server.', 'error');
    return;
  }

  if (
    entries.length > 10 &&
    !window.confirm(
      `Update ${entries.length} entries with Tavily + Gemma? This can take several minutes and uses your API quota.`,
    )
  ) {
    return;
  }

  state.updating = true;
  updateSelectionUI();

  const queue = [...entries];
  const total = entries.length;
  let completed = 0;
  let updated = 0;
  let unchanged = 0;
  let failed = 0;
  const failures = [];

  const worker = async () => {
    while (queue.length > 0) {
      const entry = queue.shift();
      els.updateProgress.textContent = `${completed + 1}/${total} · ${entry.name}`;
      try {
        const result = await api('/api/awards/update', {
          method: 'POST',
          body: JSON.stringify({ name: entry.name, rowNumber: entry.rowNumber }),
        });
        if (result.updated) updated += 1;
        else unchanged += 1;
      } catch (error) {
        failed += 1;
        failures.push(`${entry.name}: ${error.message}`);
      }
      completed += 1;
      els.updateProgress.textContent = `${completed}/${total} processed`;
    }
  };

  await Promise.all(Array.from({ length: Math.min(3, total) }, () => worker()));

  state.updating = false;
  await reloadEntries();
  updateSelectionUI();
  els.updateProgress.textContent = `Updated ${updated} · unchanged ${unchanged} · failed ${failed}`;
  toast(
    `Detail update finished: ${updated} updated, ${unchanged} unchanged, ${failed} failed.`,
    failed > 0 ? 'error' : 'ok',
  );
  if (failures.length > 0) toast(failures[0], 'error');
  setTimeout(() => {
    if (!state.updating) els.updateProgress.textContent = '';
  }, 8_000);
}

/* -------------------------------------------------------------------------- */
/* Context menu + manual edit                                                 */
/* -------------------------------------------------------------------------- */

function stripApply(text) {
  return String(text ?? '')
    .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
    .trim();
}

function openContextMenu(event, entry) {
  state.contextEntry = entry;
  els.contextTitle.textContent = entry.name;
  els.contextMenu.hidden = false;
  els.contextMenu.style.left = '0px';
  els.contextMenu.style.top = '0px';

  const rect = els.contextMenu.getBoundingClientRect();
  const left = Math.max(8, Math.min(event.clientX, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(event.clientY, window.innerHeight - rect.height - 8));
  els.contextMenu.style.left = `${left}px`;
  els.contextMenu.style.top = `${top}px`;
  els.contextEdit.focus({ preventScroll: true });
}

function closeContextMenu() {
  els.contextMenu.hidden = true;
  state.contextEntry = null;
}

function openEditModal(entry) {
  state.editEntry = entry;
  state.previousFocus =
    document.querySelector(`#entriesBody tr[data-id="${CSS.escape(entry.id)}"]`) ??
    document.activeElement;

  els.editName.value = entry.name;
  els.editMoney.value = entry.award ?? '';
  els.editUrl.value = entry.url ?? '';
  els.editOpens.value = entry.opensDate ?? '';
  els.editDeadline.value = entry.deadlineDate ?? '';
  els.editDescription.value = stripApply(entry.description);
  els.editTags.value = (entry.tags ?? []).join('; ');
  els.saveEdit.disabled = false;
  els.saveEdit.textContent = 'Save changes';

  els.editScrim.hidden = false;
  els.editModal.inert = false;
  els.editModal.classList.add('is-open');
  els.editModal.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => els.editScrim.classList.add('is-open'));
  document.body.classList.add('is-locked');
  setTimeout(() => els.editName.focus({ preventScroll: true }), 120);
}

function closeEditModal() {
  els.editModal.classList.remove('is-open');
  els.editModal.setAttribute('aria-hidden', 'true');
  els.editModal.inert = true;
  els.editScrim.classList.remove('is-open');
  setTimeout(() => {
    els.editScrim.hidden = true;
  }, 220);
  document.body.classList.remove('is-locked');
  state.editEntry = null;

  if (state.previousFocus instanceof HTMLElement) {
    state.previousFocus.focus({ preventScroll: true });
  }
}

async function saveEditedEntry(event) {
  event.preventDefault();
  const entry = state.editEntry;
  if (!entry) return;

  const about = els.editDescription.value.trim();
  const url = els.editUrl.value.trim();

  const fields = {
    name: els.editName.value.trim(),
    award: els.editMoney.value.trim(),
    opens: els.editOpens.value || '',
    deadline: els.editDeadline.value || '',
    description: about,
    tags: els.editTags.value.trim(),
    url,
  };

  if (!fields.name) {
    toast('A scholarship name is required.', 'error');
    els.editName.focus();
    return;
  }

  els.saveEdit.disabled = true;
  els.saveEdit.textContent = 'Saving…';

  try {
    await api('/api/awards/edit', {
      method: 'POST',
      body: JSON.stringify({
        name: entry.name,
        rowNumber: entry.rowNumber,
        fields,
      }),
    });
    state.selection.delete(entry.id);
    closeEditModal();
    toast('Scholarship updated.', 'ok');
    await reloadEntries();
  } catch (error) {
    toast(error.message, 'error');
    els.saveEdit.disabled = false;
    els.saveEdit.textContent = 'Save changes';
  }
}

async function deleteEntry(entry) {
  if (!entry) return;
  const confirmed = window.confirm(
    `Delete "${entry.name}" from the spreadsheet? This also removes its sign-ups.`,
  );
  if (!confirmed) return;

  try {
    await api('/api/awards/delete', {
      method: 'POST',
      body: JSON.stringify({ name: entry.name, rowNumber: entry.rowNumber }),
    });
    state.selection.delete(entry.id);
    toast(`Deleted “${entry.name}”.`, 'ok');
    await reloadEntries();
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* -------------------------------------------------------------------------- */
/* Stats                                                                      */
/* -------------------------------------------------------------------------- */

function kpiCard(label, value, note) {
  return h(
    'article',
    { class: 'kpi' },
    h('span', { class: 'kpi-label' }, label),
    h('span', { class: 'kpi-value', title: value }, value),
    h('span', { class: 'kpi-note', title: note }, note),
  );
}

function renderStats() {
  const stats = state.stats;
  if (!stats) return;

  const totals = stats.totals;
  els.statsScope.textContent = `${formatInt(totals.entries)} entries`;
  els.statsFoot.textContent = `Computed ${formatTime(stats.generatedAt)} · ${formatInt(totals.entries)} entries`;
  els.dueMonthLabel.textContent = `${monthName(stats.today)} · ${formatInt(totals.dueThisMonth)}`;
  els.categoryHeading.textContent = totals.signups > 0 ? 'Types by sign-ups' : 'Types by entries';

  const pipelineNote =
    totals.soon > 0
      ? `${formatInt(totals.soon)} closing soon`
      : `${formatInt(totals.upcoming)} upcoming`;
  const dueNote = totals.dueNext30
    ? `${formatInt(totals.dueNext30)} in the next 30 days`
    : stats.nextDeadline
      ? `Next: ${formatDate(stats.nextDeadline.deadlineDate, false)}`
      : 'No deadlines on file';

  els.kpis.replaceChildren(
    kpiCard(
      'Scholarships',
      formatInt(totals.entries),
      `${formatInt(totals.active)} active · ${formatInt(totals.categories)} types`,
    ),
    kpiCard(
      'Total aid',
      formatMoneyCompact(totals.totalAward),
      `avg ${formatMoneyCompact(totals.averageAward)} per award`,
    ),
    kpiCard(
      'Due this month',
      formatInt(totals.dueThisMonth),
      dueNote,
    ),
    kpiCard(
      'Sign-ups',
      formatInt(totals.signups),
      `${formatInt(totals.open)} open · ${pipelineNote}`,
    ),
  );

  renderMonthChart(stats.months ?? [], stats.today);
  renderCategoryChart(stats.byCategory ?? []);
  renderTopSignups(stats.topSignups ?? []);
  renderDueList(stats.dueThisMonthList ?? []);
}

function renderMonthChart(months, today) {
  const max = Math.max(1, ...months.map((month) => month.count));
  const currentKey = (today ?? '').slice(0, 7);

  els.monthChart.replaceChildren(
    ...months.map((month) => {
      const percent = month.count === 0 ? 2 : Math.max(8, Math.round((month.count / max) * 100));
      return h(
        'div',
        {
          class: `month${month.key === currentKey ? ' is-current' : ''}`,
          title: `${month.label} ${month.year}: ${month.count} deadlines`,
        },
        h('span', { class: 'month-count' }, month.count || '·'),
        h(
          'div',
          { class: 'month-track' },
          h('div', { class: 'month-bar', style: `height:${percent}%` }),
        ),
        h('span', { class: 'month-label' }, month.label),
      );
    }),
  );
}

function renderCategoryChart(categories) {
  const top = categories.slice(0, 6);
  const max = Math.max(1, ...top.map((category) => category.signups || category.count));
  els.catNote.textContent = categories.length > top.length ? `top ${top.length} of ${categories.length}` : '';

  if (top.length === 0) {
    els.categoryChart.replaceChildren(h('p', { class: 'empty-line' }, 'No categories yet.'));
    return;
  }

  els.categoryChart.replaceChildren(
    ...top.map((category) => {
      const value = category.signups || category.count;
      const percent = Math.max(category.count > 0 ? 3 : 0, Math.round((value / max) * 100));
      return h(
        'div',
        { class: 'cat-row', title: `${category.category}: ${formatInt(category.signups)} sign-ups across ${formatInt(category.count)} entries` },
        h('span', { class: 'cat-name' }, category.category),
        h(
          'span',
          { class: 'cat-value' },
          category.signups ? `${formatInt(category.signups)} sign-ups` : `${formatInt(category.count)} entries`,
        ),
        h('div', { class: 'cat-track' }, h('div', { class: 'cat-fill', style: `width:${percent}%` })),
      );
    }),
  );
}

function renderTopSignups(entries) {
  if (entries.length === 0) {
    els.topSignups.replaceChildren(h('li', { class: 'empty-line' }, 'No sign-up data yet.'));
    return;
  }

  els.topSignups.replaceChildren(
    ...entries.map((entry, index) =>
      h(
        'li',
        {
          class: 'rank-item is-linked',
          title: `Open ${entry.name}`,
          on: { click: () => openEntryById(entry.id) },
        },
        h('span', { class: 'rank-num' }, String(index + 1).padStart(2, '0')),
        h('span', { class: 'rank-name' }, entry.name),
        h('span', { class: 'rank-value' }, formatInt(entry.signups)),
      ),
    ),
  );
}

function renderDueList(entries) {
  if (entries.length === 0) {
    els.dueList.replaceChildren(
      h('li', { class: 'empty-line' }, 'Nothing closes this month. Check the next 30 days for what is coming up.'),
    );
    return;
  }

  els.dueList.replaceChildren(
    ...entries.map((entry) => {
      const date = parseDateOnly(entry.deadlineDate);
      return h(
        'li',
        {
          class: 'due-item',
          title: `Open ${entry.name}`,
          on: { click: () => openEntryById(entry.id) },
        },
        h(
          'span',
          { class: 'due-date' },
          h('span', { class: 'due-day' }, date.getDate()),
          h('span', { class: 'due-mon' }, date.toLocaleDateString('en-US', { month: 'short' })),
        ),
        h(
          'span',
          {},
          h('span', { class: 'due-name' }, entry.name),
          h(
            'span',
            { class: 'due-sub' },
            [entry.category, entry.daysUntil === 0 ? 'due today' : `${entry.daysUntil}d left`].filter(Boolean).join(' · '),
          ),
        ),
        h('span', { class: 'due-award' }, formatMoneyCompact(entry.awardValue)),
      );
    }),
  );
}

/* -------------------------------------------------------------------------- */
/* Drawer                                                                     */
/* -------------------------------------------------------------------------- */

function openEntryById(id) {
  const entry = state.entries.find((candidate) => candidate.id === id);
  if (entry) openEntry(entry);
}

function openEntry(entry) {
  state.selected = entry;
  state.previousFocus = document.activeElement;

  const status = statusInfo(entry.effectiveStatus);
  const deadline = deadlineMeta(entry);
  const url = externalUrl(entry.url);
  const about = String(entry.description ?? '')
    .replace(/\s*Apply:\s*https?:\/\/\S+/i, '')
    .trim();
  const deadlineValue = [
    entry.opensDate ? `Opens ${formatDate(entry.opensDate)}` : '',
    entry.deadlineDate ? `Due ${formatDate(entry.deadlineDate)}` : deadline.text,
  ]
    .filter(Boolean)
    .join(' · ');

  const facts = h(
    'dl',
    { class: 'facts' },
    h('div', { class: 'fact' }, h('dt', {}, 'Award'), h('dd', {}, entry.award || formatMoney(entry.awardValue))),
    h('div', { class: 'fact' }, h('dt', {}, 'Opens / due'), h('dd', {}, deadlineValue || '—')),
    h('div', { class: 'fact' }, h('dt', {}, 'Type'), h('dd', {}, entry.category)),
    h('div', { class: 'fact' }, h('dt', {}, 'Sign-ups'), h('dd', {}, entry.signups ? formatInt(entry.signups) : '—')),
  );

  const tags = Array.isArray(entry.tags) ? entry.tags : [];

  const rawRows = Object.entries(entry.raw ?? {}).filter(([, value]) => String(value).trim() !== '');
  const rawTable = h(
    'table',
    { class: 'raw-table' },
    h(
      'tbody',
      {},
      ...rawRows.map(([key, value]) => h('tr', {}, h('td', {}, key), h('td', {}, value))),
    ),
  );

  els.drawerBody.replaceChildren(
    h(
      'div',
      {},
      h('span', { class: 'eyebrow' }, `Row ${entry.rowNumber} · ${entry.category}`),
      h('h2', { class: 'detail-title', id: 'drawerTitle' }, entry.name),
      entry.sponsor ? h('p', { class: 'detail-sponsor' }, entry.sponsor) : null,
      h(
        'div',
        { class: 'detail-status' },
        h('span', { class: `pill ${status.className}` }, status.label),
      ),
      facts,
      about
        ? h(
            'section',
            { class: 'detail-section' },
            h('h3', {}, 'About'),
            h('p', {}, about),
          )
        : null,
      entry.eligibility
        ? h(
            'section',
            { class: 'detail-section' },
            h('h3', {}, 'Eligibility'),
            h('p', {}, entry.eligibility),
          )
        : null,
      tags.length > 0
        ? h(
            'section',
            { class: 'detail-section' },
            h('h3', {}, 'Tags'),
            h('div', { class: 'tag-list' }, ...tags.map((tag) => h('span', { class: 'tag-chip' }, tag))),
          )
        : null,
      h(
        'section',
        { class: 'detail-section' },
        h('h3', {}, 'Spreadsheet row'),
        rawTable,
      ),
    ),
  );

  if (url) {
    els.drawerLink.href = url;
    els.drawerLink.classList.remove('is-disabled');
    els.drawerLink.setAttribute('aria-disabled', 'false');
  } else {
    els.drawerLink.removeAttribute('href');
    els.drawerLink.classList.add('is-disabled');
    els.drawerLink.setAttribute('aria-disabled', 'true');
  }

  els.drawerScrim.hidden = false;
  els.detailDrawer.inert = false;
  els.detailDrawer.classList.add('is-open');
  els.detailDrawer.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => els.drawerScrim.classList.add('is-open'));
  document.body.classList.add('is-locked');
  els.closeDrawer.focus({ preventScroll: true });
}

function closeDrawer() {
  els.detailDrawer.classList.remove('is-open');
  els.detailDrawer.setAttribute('aria-hidden', 'true');
  els.detailDrawer.inert = true;
  els.drawerScrim.classList.remove('is-open');
  setTimeout(() => {
    els.drawerScrim.hidden = true;
  }, 220);
  document.body.classList.remove('is-locked');

  if (state.previousFocus instanceof HTMLElement) state.previousFocus.focus({ preventScroll: true });
}

async function copySelectedEntry() {
  const entry = state.selected;
  if (!entry) return;
  const summary = [
    entry.name,
    entry.sponsor,
    `Award: ${entry.award || '—'}`,
    `Deadline: ${entry.deadlineDate ? formatDate(entry.deadlineDate) : entry.deadline || '—'}`,
    `Type: ${entry.category}`,
    entry.url ? `Apply: ${entry.url}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    await navigator.clipboard.writeText(summary);
    toast('Entry summary copied.', 'ok');
  } catch {
    toast('Clipboard access was blocked by the browser.', 'error');
  }
}

/* -------------------------------------------------------------------------- */
/* Discovery                                                                  */
/* -------------------------------------------------------------------------- */

function openDiscover() {
  state.previousFocus = document.activeElement;
  renderIntegrations();

  els.modalScrim.hidden = false;
  els.discoverModal.inert = false;
  els.discoverModal.classList.add('is-open');
  els.discoverModal.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => els.modalScrim.classList.add('is-open'));
  document.body.classList.add('is-locked');
  setTimeout(() => els.discoverQuery.focus({ preventScroll: true }), 120);
}

function closeDiscover() {
  els.discoverModal.classList.remove('is-open');
  els.discoverModal.setAttribute('aria-hidden', 'true');
  els.discoverModal.inert = true;
  els.modalScrim.classList.remove('is-open');
  setTimeout(() => {
    els.modalScrim.hidden = true;
  }, 220);
  document.body.classList.remove('is-locked');

  if (state.previousFocus instanceof HTMLElement) state.previousFocus.focus({ preventScroll: true });
}

function integrationChip(label, enabled) {
  return h(
    'span',
    { class: `integration${enabled ? ' is-on' : ''}` },
    h('span', { class: 'dot' }),
    `${label} ${enabled ? 'on' : 'off'}`,
  );
}

function renderIntegrations() {
  const integrations = state.integrations ?? {
    tavily: false,
    llm: false,
    llmWebSearch: false,
    llmModel: '',
    discoveryEnabled: true,
  };

  els.integrationChips.replaceChildren(
    integrationChip('Tavily', Boolean(integrations.tavily)),
    integrationChip(integrations.llm ? integrations.llmModel : 'LLM', Boolean(integrations.llm)),
    integrationChip('Web search', Boolean(integrations.llmWebSearch)),
  );

  els.useLlm.disabled = !integrations.llm;
  if (!integrations.llm) els.useLlm.checked = false;

  const discoveryDisabled = integrations.discoveryEnabled === false;
  const canResearch =
    !discoveryDisabled &&
    (Boolean(integrations.tavily) || Boolean(integrations.llm && integrations.llmWebSearch));
  els.discoverSubmit.disabled = !canResearch;
  els.discoverSubmit.title = canResearch ? '' : 'Add Tavily or LLM web-search credentials first.';

  if (discoveryDisabled) {
    els.discoverNote.textContent =
      'Discovery is disabled. Set DISCOVERY_ENABLED=true in .env and restart the server.';
    return;
  }

  if (canResearch) {
    if (integrations.tavily && integrations.llm) {
      els.discoverNote.textContent =
        'Tavily gathers live sources, then the LLM turns them into structured entries you can append to the sheet.';
    } else if (integrations.tavily) {
      els.discoverNote.textContent =
        'Tavily gathers live web results. Connect an LLM to extract award, deadline, and eligibility automatically.';
    } else {
      els.discoverNote.textContent =
        'The LLM is searching the web directly. Results are extracted into fields you can append to the sheet.';
    }
    return;
  }

  els.discoverNote.replaceChildren(
    h('span', {}, 'No research source is configured. Add '),
    h('code', {}, 'TAVILY_API_KEY'),
    h('span', {}, ' and/or '),
    h('code', {}, 'LLM_API_KEY'),
    h('span', {}, ' to '),
    h('code', {}, '.env'),
    h('span', {}, ', then restart the server. For a search-enabled model that does not use Tavily, also set '),
    h('code', {}, 'LLM_WEB_SEARCH=true'),
    h('span', {}, '.'),
  );
}

function skeletonCard() {
  return h('div', { class: 'skeleton' });
}

async function runDiscover(event) {
  event.preventDefault();
  const query = els.discoverQuery.value.trim();
  if (query.length < 3) {
    toast('Enter a more specific search query.', 'error');
    els.discoverQuery.focus();
    return;
  }

  els.discoverSubmit.classList.add('is-busy');
  els.discoverSubmit.textContent = 'Searching…';
  els.discoverNote.textContent = 'Researching live sources…';
  els.discoverResults.replaceChildren(skeletonCard(), skeletonCard());

  try {
    const data = await api('/api/discover', {
      method: 'POST',
      body: JSON.stringify({ query, useLlm: els.useLlm.checked }),
    });
    renderDiscoverResults(data);
  } catch (error) {
    els.discoverResults.replaceChildren();
    const hint =
      error.code === 'NOT_CONFIGURED'
        ? ' Add TAVILY_API_KEY or LLM_API_KEY in .env, then restart the server.'
        : '';
    els.discoverResults.append(
      h('div', { class: 'discover-error' }, `${error.message}${hint}`),
    );
    els.discoverNote.textContent = 'Discovery did not complete.';
  } finally {
    els.discoverSubmit.classList.remove('is-busy');
    els.discoverSubmit.textContent = 'Search';
  }
}

function renderDiscoverResults(data) {
  const results = data.results ?? [];
  els.discoverResults.replaceChildren();

  if (data.notice) {
    els.discoverResults.append(h('div', { class: 'discover-note' }, data.notice));
  }

  if (results.length === 0) {
    els.discoverResults.append(
      h('p', { class: 'empty-line' }, 'No verifiable scholarships came back for that query. Try a narrower topic or a different deadline window.'),
    );
    return;
  }

  els.discoverResults.append(
    h(
      'div',
      { class: 'results-head' },
      h('span', {}, `${formatInt(results.length)} opportunities`),
      h('span', {}, data.mode === 'llm' ? 'LLM structured' : 'Web results'),
    ),
  );

  for (const result of results) {
    const url = externalUrl(result.url);
    const opensLabel = result.opensDate ? formatDate(result.opensDate) : result.opens || '';
    const deadlineLabel = result.deadlineDate
      ? formatDate(result.deadlineDate)
      : result.deadline || '';

    const resultCard = h(
      'article',
      { class: 'result' },
      h(
        'div',
        { class: 'result-head' },
        h('span', { class: 'result-tag' }, result.source === 'llm' ? 'LLM extract' : 'Web result'),
        h('span', { class: 'result-conf' }, `${Math.round((Number(result.confidence) || 0) * 100)}% confidence`),
      ),
      h(
        'h3',
        {},
        url
          ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, result.name)
          : result.name,
      ),
      result.sponsor || result.category
        ? h('p', { class: 'result-meta' }, [result.sponsor, result.category].filter(Boolean).join(' · '))
        : null,
      result.award || opensLabel || deadlineLabel
        ? h(
            'div',
            { class: 'result-facts' },
            result.award ? h('span', { class: 'result-fact' }, result.award) : null,
            opensLabel ? h('span', { class: 'result-fact' }, `Opens ${opensLabel}`) : null,
            deadlineLabel ? h('span', { class: 'result-fact' }, `Due ${deadlineLabel}`) : null,
            result.eligibility ? h('span', { class: 'result-fact' }, result.eligibility) : null,
          )
        : null,
      result.description ? h('p', { class: 'result-snippet' }, result.description) : null,
      h(
        'div',
        { class: 'result-foot' },
        url
          ? h('a', { class: 'text-link', href: url, target: '_blank', rel: 'noopener noreferrer' }, `Source · ${hostLabel(url)} ↗`)
          : h('span', { class: 'text-link' }, 'No source URL'),
        null,
      ),
    );

    const addButton = h(
      'button',
      {
        class: 'btn btn-ghost btn-small',
        type: 'button',
        on: {
          click: async () => {
            addButton.classList.add('is-busy');
            addButton.textContent = 'Adding…';
            try {
              await api('/api/entries', {
                method: 'POST',
                body: JSON.stringify({
                  fields: {
                    name: result.name,
                    sponsor: result.sponsor,
                    category: result.category,
                    award: result.award,
                    opens: result.opensDate || result.opens,
                    deadline: result.deadlineDate || result.deadline,
                    status: 'Open',
                    url: result.url,
                    description: result.description,
                    eligibility: result.eligibility,
                  },
                }),
              });
              addButton.textContent = 'Added';
              addButton.classList.remove('btn-ghost');
              addButton.classList.add('btn-solid');
              addButton.disabled = true;
              toast(`Added “${result.name}” to the sheet.`, 'ok');
              await reloadEntries();
            } catch (error) {
              addButton.classList.remove('is-busy');
              addButton.textContent = 'Add to sheet';
              toast(error.message, 'error');
            }
          },
        },
      },
      'Add to sheet',
    );

    resultCard.querySelector('.result-foot').append(addButton);
    els.discoverResults.append(resultCard);
  }

  const sources = (data.sources ?? []).filter((source) => externalUrl(source.url));
  if (sources.length > 0) {
    els.discoverResults.append(
      h(
        'div',
        { class: 'sources-row' },
        h('span', {}, 'Sources:'),
        ...sources.map((source) =>
          h(
            'a',
            { href: externalUrl(source.url), target: '_blank', rel: 'noopener noreferrer' },
            hostLabel(source.url),
          ),
        ),
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Bottom discovery panel                                                     */
/* -------------------------------------------------------------------------- */

function renderPanelIntegrations() {
  const updater = state.status?.updater ?? {
    tavily: false,
    gemma: false,
    model: '',
    ready: false,
  };

  els.panelIntegrationChips.replaceChildren(
    integrationChip('Tavily', Boolean(updater.tavily)),
    integrationChip(updater.gemma ? updater.model : 'Gemma', Boolean(updater.gemma)),
  );
  els.panelDiscoverSubmit.disabled = !updater.ready;

  if (!updater.ready) {
    els.panelDiscoverNote.replaceChildren(
      h('span', {}, 'Add '),
      h('code', {}, 'TAVILY_API_KEY'),
      h('span', {}, ' and '),
      h('code', {}, 'GEMMA_API_KEY'),
      h('span', {}, ' to '),
      h('code', {}, '.env'),
      h('span', {}, ', then restart the server.'),
    );
    return;
  }

  if (!state.panelHasResults) {
    els.panelDiscoverNote.textContent = '';
  }
}

function focusDiscoverPanel() {
  els.discoverPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => els.panelDiscoverQuery.focus({ preventScroll: true }), 250);
}

async function runPanelDiscover(event) {
  event.preventDefault();
  const query = els.panelDiscoverQuery.value.trim();
  if (query.length < 3) {
    toast('Enter a more specific search query.', 'error');
    els.panelDiscoverQuery.focus();
    return;
  }

  const updater = state.status?.updater;
  if (!updater?.ready) {
    toast('Add TAVILY_API_KEY and GEMMA_API_KEY to .env, then restart.', 'error');
    return;
  }

  els.panelDiscoverSubmit.classList.add('is-busy');
  els.panelDiscoverSubmit.textContent = 'Searching…';
  els.panelDiscoverNote.textContent = 'Searching live sources with Tavily and Gemma…';
  els.panelDiscoverResults.replaceChildren(skeletonCard(), skeletonCard(), skeletonCard());

  try {
    const data = await api('/api/discover/gemma', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    renderPanelResults(data);
  } catch (error) {
    state.panelHasResults = false;
    els.panelDiscoverResults.replaceChildren();
    els.panelDiscoverNote.textContent = `Search failed: ${error.message}`;
    toast(error.message, 'error');
  } finally {
    els.panelDiscoverSubmit.classList.remove('is-busy');
    els.panelDiscoverSubmit.textContent = 'Search databases';
  }
}

function renderPanelResults(data) {
  const results = data.results ?? [];
  state.panelHasResults = results.length > 0;
  els.panelDiscoverResults.replaceChildren();

  if (results.length === 0) {
    els.panelDiscoverNote.textContent =
      data.notice || 'No reliable new awards came back for that search.';
    els.panelDiscoverResults.append(
      h(
        'div',
        { class: 'discover-empty' },
        h('strong', {}, 'Nothing verified yet'),
        h(
          'span',
          {},
          'Try a broader query, a different school, or a specific program name. Gemma only returns opportunities backed by live sources.',
        ),
      ),
    );
    return;
  }

  const engineLabel =
    data.mode === 'gemma'
      ? 'Gemma + Tavily'
      : data.mode === 'gemini'
        ? 'Gemini fallback + Tavily'
        : 'Tavily';

  els.panelDiscoverNote.textContent =
    data.notice ||
    `${engineLabel} found ${formatInt(results.length)} result${
      results.length === 1 ? '' : 's'
    } for “${data.query ?? ''}”. Check each link before adding.`;

  els.panelDiscoverResults.append(
    h(
      'div',
      { class: 'results-head panel-results-head' },
      h('span', {}, `${formatInt(results.length)} opportunities`),
      h('span', {}, engineLabel),
    ),
  );

  for (const result of results) {
    const url = externalUrl(result.url);
    const opensLabel = result.opensDate ? formatDate(result.opensDate) : result.opens || '';
    const deadlineLabel = result.deadlineDate
      ? formatDate(result.deadlineDate)
      : result.deadline || '';

    const card = h(
      'article',
      { class: 'result' },
      h(
        'div',
        { class: 'result-head' },
        h(
          'span',
          { class: 'result-tag' },
          result.source === 'web' ? 'Web result' : `${engineLabel.split(' +')[0]} find`,
        ),
        h(
          'span',
          { class: 'result-conf' },
          `${Math.round((Number(result.confidence) || 0) * 100)}% confidence`,
        ),
      ),
      h(
        'h3',
        {},
        url
          ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, result.name)
          : result.name,
      ),
      result.sponsor || result.category
        ? h(
            'p',
            { class: 'result-meta' },
            [result.sponsor, result.category].filter(Boolean).join(' · '),
          )
        : null,
      result.award || opensLabel || deadlineLabel || result.eligibility
        ? h(
            'div',
            { class: 'result-facts' },
            result.award ? h('span', { class: 'result-fact' }, result.award) : null,
            opensLabel ? h('span', { class: 'result-fact' }, `Opens ${opensLabel}`) : null,
            deadlineLabel ? h('span', { class: 'result-fact' }, `Due ${deadlineLabel}`) : null,
            result.eligibility
              ? h('span', { class: 'result-fact' }, result.eligibility)
              : null,
          )
        : null,
      result.description ? h('p', { class: 'result-snippet' }, result.description) : null,
      h(
        'div',
        { class: 'result-foot' },
        url
          ? h(
              'a',
              { class: 'text-link', href: url, target: '_blank', rel: 'noopener noreferrer' },
              `Source · ${hostLabel(url)} ↗`,
            )
          : h('span', { class: 'text-link' }, 'No source URL'),
        null,
      ),
    );

    const alreadyExists = state.entries.some(
      (entry) => awardMatchKey(entry.name) === awardMatchKey(result.name),
    );

    const addButton = h(
      'button',
      {
        class: 'btn btn-ghost btn-small',
        type: 'button',
        disabled: alreadyExists,
        on: {
          click: async () => {
            addButton.classList.add('is-busy');
            addButton.textContent = 'Adding…';
            try {
              await api('/api/entries', {
                method: 'POST',
                body: JSON.stringify({
                  fields: {
                    name: result.name,
                    sponsor: result.sponsor,
                    category: result.category,
                    award: result.award,
                    opens: result.opensDate || result.opens,
                    deadline: result.deadlineDate || result.deadline,
                    status: 'Open',
                    url: result.url,
                    description: result.description,
                    eligibility: result.eligibility,
                  },
                }),
              });
              addButton.textContent = 'Added';
              addButton.classList.remove('btn-ghost');
              addButton.classList.add('btn-solid');
              addButton.disabled = true;
              toast(`Added “${result.name}” to the sheet.`, 'ok');
              await reloadEntries();
            } catch (error) {
              addButton.classList.remove('is-busy');
              addButton.textContent = 'Add to database';
              toast(error.message, 'error');
            }
          },
        },
      },
      alreadyExists ? 'Already in database' : 'Add to database',
    );

    card.querySelector('.result-foot').append(addButton);
    els.panelDiscoverResults.append(card);
  }

  const sources = (data.sources ?? []).filter((source) => externalUrl(source.url));
  if (sources.length > 0) {
    els.panelDiscoverResults.append(
      h(
        'div',
        { class: 'sources-row panel-sources-row' },
        h('span', {}, 'Sources:'),
        ...sources.map((source) =>
          h(
            'a',
            { href: externalUrl(source.url), target: '_blank', rel: 'noopener noreferrer' },
            hostLabel(source.url),
          ),
        ),
      ),
    );
  }
}

/* -------------------------------------------------------------------------- */
/* Toasts + clock                                                             */
/* -------------------------------------------------------------------------- */

function toast(message, tone = 'ok') {
  const node = h('div', { class: `toast is-${tone}` }, message);
  els.toasts.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transform = 'translateX(6px)';
    setTimeout(() => node.remove(), 200);
  }, 4_000);
}

function tickClock() {
  els.clock.textContent = new Date().toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

function bindEvents() {
  let searchTimer = null;
  els.searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = els.searchInput.value;
      state.page = 1;
      applyFilters();
    }, 110);
  });

  els.statusChips.addEventListener('click', (event) => {
    const button = event.target.closest('[data-status]');
    if (!button) return;
    state.statusFilter = button.dataset.status;
    state.page = 1;
    els.statusChips.querySelectorAll('.chip').forEach((chip) => {
      chip.classList.toggle('is-active', chip === button);
    });
    applyFilters();
  });

  els.categoryFilter.addEventListener('change', () => {
    state.category = els.categoryFilter.value;
    state.page = 1;
    applyFilters();
  });

  els.sortSelect.addEventListener('change', () => {
    state.sort = els.sortSelect.value;
    state.page = 1;
    applyFilters();
  });

  els.prevPage.addEventListener('click', () => {
    if (state.page > 1) {
      state.page -= 1;
      applyFilters();
      els.tableWrap.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  els.nextPage.addEventListener('click', () => {
    const pageCount = Math.max(1, Math.ceil(state.filtered.length / state.pageSize));
    if (state.page < pageCount) {
      state.page += 1;
      applyFilters();
      els.tableWrap.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  els.clearFilters.addEventListener('click', () => {
    state.query = '';
    state.statusFilter = 'all';
    state.category = 'all';
    state.sort = 'deadline';
    state.page = 1;
    els.searchInput.value = '';
    els.categoryFilter.value = 'all';
    els.sortSelect.value = 'deadline';
    els.statusChips.querySelectorAll('.chip').forEach((chip) => {
      chip.classList.toggle('is-active', chip.dataset.status === 'all');
    });
    applyFilters();
  });

  els.retryBtn.addEventListener('click', () => loadAll());

  els.selectAllBtn.addEventListener('click', toggleSelectAll);
  els.clearSelectionBtn.addEventListener('click', clearSelection);
  els.updateDetailsBtn.addEventListener('click', updateSelectedDetails);

  els.contextEdit.addEventListener('click', () => {
    const entry = state.contextEntry;
    closeContextMenu();
    if (entry) openEditModal(entry);
  });

  els.contextDelete.addEventListener('click', () => {
    const entry = state.contextEntry;
    closeContextMenu();
    if (entry) deleteEntry(entry);
  });

  els.closeEdit.addEventListener('click', closeEditModal);
  els.cancelEdit.addEventListener('click', closeEditModal);
  els.editScrim.addEventListener('click', closeEditModal);
  els.editForm.addEventListener('submit', saveEditedEntry);

  document.addEventListener('click', (event) => {
    if (!els.contextMenu.hidden && !els.contextMenu.contains(event.target)) {
      closeContextMenu();
    }
  });
  els.tableWrap.addEventListener('scroll', closeContextMenu);
  window.addEventListener('resize', closeContextMenu);

  els.refreshBtn.addEventListener('click', async () => {
    if (els.refreshBtn.classList.contains('is-busy')) return;
    els.refreshBtn.classList.add('is-busy');
    els.refreshBtn.textContent = 'Refreshing…';
    try {
      await api('/api/refresh', { method: 'POST' });
      await loadAll({ silent: true });
      toast('Spreadsheet synced.', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoadedState();
    }
  });

  els.closeDrawer.addEventListener('click', closeDrawer);
  els.drawerScrim.addEventListener('click', closeDrawer);
  els.copyEntry.addEventListener('click', copySelectedEntry);

  els.discoverBtn.addEventListener('click', focusDiscoverPanel);
  els.closeDiscover.addEventListener('click', closeDiscover);
  els.modalScrim.addEventListener('click', closeDiscover);
  els.discoverForm.addEventListener('submit', runDiscover);

  els.panelDiscoverForm.addEventListener('submit', runPanelDiscover);
  els.panelPresets.addEventListener('click', (event) => {
    const button = event.target.closest('[data-query]');
    if (!button) return;
    els.panelDiscoverQuery.value = button.dataset.query;
    els.panelDiscoverForm.requestSubmit();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (!els.contextMenu.hidden) closeContextMenu();
      else if (els.editModal.classList.contains('is-open')) closeEditModal();
      else if (els.discoverModal.classList.contains('is-open')) closeDiscover();
      else if (els.detailDrawer.classList.contains('is-open')) closeDrawer();
      return;
    }

    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.isContentEditable;
    const layerOpen =
      els.discoverModal.classList.contains('is-open') || els.detailDrawer.classList.contains('is-open');
    if (event.key === '/' && !typing && !layerOpen) {
      event.preventDefault();
      els.searchInput.focus();
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Logo + boot                                                                */
/* -------------------------------------------------------------------------- */

function setupLogo() {
  const brand = document.querySelector('.brand');
  const image = document.querySelector('.brand-img');
  if (!brand) return;

  if (!image) {
    brand.classList.add('brand--fallback');
    return;
  }

  // The server swaps src for data-logo-src when no logo file exists, which
  // keeps the network log clean and leaves the inline wordmark visible.
  if (image.dataset.logoSrc) {
    image.remove();
    brand.classList.add('brand--fallback');
    return;
  }

  if (image.complete && image.naturalWidth > 0) {
    brand.classList.add('brand--loaded');
    return;
  }

  image.addEventListener('load', () => brand.classList.add('brand--loaded'), { once: true });
  image.addEventListener(
    'error',
    () => {
      image.remove();
      brand.classList.add('brand--fallback');
    },
    { once: true },
  );
}

function init() {
  setupLogo();
  bindEvents();
  tickClock();
  setInterval(tickClock, 1_000);
  loadAll();
}

init();
