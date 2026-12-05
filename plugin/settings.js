const strings = {
  zh: {
    title: 'Bili 版本',
    check: '检查更新',
    rollback: '恢复此版本',
    manage: count => '管理本地版本（' + count + '）',
    active: '使用中',
    retained: '可恢复',
    cached: '已缓存',
    damaged: '损坏的组件',
    remove: '删除',
    confirmRemove: (version, restorable) => restorable
      ? '删除 ' + version + ' 后将无法从这里恢复该版本。'
      : '删除本地组件 ' + version + '？',
    cancel: '取消',
    removed: '已删除本地组件。',
    loading: '正在读取版本…',
    unavailable: '无法读取当前版本',
    checking: '正在检查更新…',
    current: '已是最新稳定版。',
    newer: version => '上游已发布 ' + version + '，当前继续使用本地版本。',
    ahead: '当前版本高于上游稳定版。',
    checkFailed: '无法检查更新，请重试。',
    failed: '操作未完成，请重试。',
    reverted: '已恢复所选版本。',
    automaticRollback: '新版启动或运行失败，已恢复可用版本。',
    phases: {
      validating: '正在校验组件…',
      probing: '正在验证折叠…',
      'preparing-state': '正在保存回退状态…',
      activating: '正在启用新版…',
      'rolling-back': '正在回退…',
    },
  },
  en: {
    title: 'Bili version',
    check: 'Check for updates',
    rollback: 'Restore',
    manage: count => 'Manage local versions (' + count + ')',
    active: 'Active',
    retained: 'Can restore',
    cached: 'Cached',
    damaged: 'Damaged component',
    remove: 'Delete',
    confirmRemove: (version, restorable) => restorable
      ? 'Deleting ' + version + ' removes it as a restore option.'
      : 'Delete local component ' + version + '?',
    cancel: 'Cancel',
    removed: 'Local component deleted.',
    loading: 'Reading version…',
    unavailable: 'Could not read the active version',
    checking: 'Checking for updates…',
    current: 'You have the latest stable release.',
    newer: version => version + ' is available upstream. Your local Bili version is still active.',
    ahead: 'Your version is newer than the stable release.',
    checkFailed: 'Could not check for updates. Try again.',
    failed: 'The operation did not finish. Try again.',
    reverted: 'Restored the selected version.',
    automaticRollback: 'The new engine failed. A working version was restored.',
    phases: {
      validating: 'Checking the component…',
      probing: 'Verifying native folding…',
      'preparing-state': 'Saving the rollback state…',
      activating: 'Enabling the new version…',
      'rolling-back': 'Restoring the previous version…',
    },
  },
};

const channel = new BroadcastChannel('billion-candy');
const pending = new Map();
let renderMaintenance = () => {};
channel.onmessage = ({data}) => {
  if (data?.from !== 'brain') return;
  if (data.type === 'maintenance-state') renderMaintenance(data.maintenance);
  if (!data.maintenance?.active) pending.get(data.reqId)?.(data);
};

async function ask(type, timeoutMs = 15000, id) {
  const reqId = crypto.randomUUID();
  let timeout;
  let retry;
  try {
    await fetch('/wake');
    return await new Promise((resolve, reject) => {
      pending.set(reqId, resolve);
      const send = () => channel.postMessage({from: 'settings', type, reqId, id});
      retry = setInterval(send, 1000);
      timeout = setTimeout(reject, timeoutMs);
      send();
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(retry);
    pending.delete(reqId);
  }
}

async function init() {
  const app = await fetch('/app-context').then(response => response.json()).catch(() => null);
  const locale = app?.context?.uiLocale ?? app?.context?.locale;
  const labels = locale?.startsWith('zh') ? strings.zh : strings.en;
  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = labels[element.dataset.label];
  }
  const active = document.querySelector('#active-version');
  const status = document.querySelector('#operation');
  const progress = document.querySelector('#progress');
  const check = document.querySelector('#check');
  const versions = document.querySelector('#versions');
  const versionCount = document.querySelector('#version-count');
  const versionList = document.querySelector('#version-list');
  let component;
  let busy = false;
  active.textContent = labels.loading;

  renderMaintenance = state => {
    if (!state) return;
    component = state.component;
    progress.hidden = !state.active;
    check.disabled = busy || state.active;
    if (!state.active) renderVersions(state.versions ?? []);
    else for (const button of versionList.querySelectorAll('button')) button.disabled = true;
    if (state.active) {
      status.textContent = labels.phases[state.phase] ?? labels.loading;
      return;
    }
    active.textContent = component ? 'v' + component.version : labels.unavailable;
    if (state.error) status.textContent = labels.failed;
    else if (state.phase === 'removed') status.textContent = labels.removed;
    else if (component?.lastRollback === 'MANUAL_ROLLBACK') status.textContent = labels.reverted;
    else if (component?.lastRollback) status.textContent = labels.automaticRollback;
    else status.textContent = '';
  };

  function renderVersions(items) {
    versions.hidden = items.length === 0;
    versionCount.textContent = labels.manage(items.length);
    const duplicateVersions = new Set(items.filter((item, index) =>
      items.findIndex(other => other.version === item.version) !== index).map(item => item.version));
    const button = (label, onClick) => {
      const element = document.createElement('button');
      element.textContent = label;
      element.disabled = busy;
      element.onclick = onClick;
      return element;
    };
    versionList.replaceChildren(...items.map(item => {
      const row = document.createElement('li');
      const name = item.version ? 'v' + item.version : labels.damaged;
      const display = duplicateVersions.has(item.version) ? name + ' · ' + item.id.slice(0, 8) : name;
      const title = document.createElement('span');
      title.textContent = display + ' · ' + (item.active ? labels.active : item.restorable ? labels.retained : labels.cached);
      const actions = document.createElement('div');
      actions.className = 'actions';
      row.append(title, actions);
      const renderActions = () => {
        actions.replaceChildren();
        if (item.active) return;
        if (item.restorable) actions.append(button(labels.rollback, () => run(() => ask('rollback-component', 65000, item.id))));
        actions.append(button(labels.remove, () => {
          const message = document.createElement('span');
          message.textContent = labels.confirmRemove(display, item.restorable);
          const confirm = button(labels.remove, () => run(() => ask('remove-component', 65000, item.id)));
          const cancel = button(labels.cancel, () => { renderActions(); actions.lastElementChild?.focus(); });
          actions.replaceChildren(message, confirm, cancel);
          cancel.focus();
        }));
      };
      renderActions();
      return row;
    }));
  }

  async function run(action) {
    if (busy) return;
    busy = true;
    check.disabled = true;
    for (const button of versionList.querySelectorAll('button')) button.disabled = true;
    try {
      await action();
    } catch {
      progress.hidden = true;
      active.textContent = component ? 'v' + component.version : labels.unavailable;
      status.textContent = labels.failed;
    } finally {
      busy = false;
      check.disabled = false;
      for (const button of versionList.querySelectorAll('button')) button.disabled = false;
    }
  }

  check.onclick = () => run(async () => {
    const state = await ask('maintenance-status', 65000);
    if (!state.ok) return;
    status.textContent = labels.checking;
    try {
      const result = await ask('check-upstream');
      status.textContent = !result.ok ? labels.checkFailed : result.updateAvailable
        ? labels.newer(result.tag) : result.tag === 'v' + component?.version
          ? labels.current : labels.ahead;
    } catch {
      status.textContent = labels.checkFailed;
    }
  });
  void run(() => ask('maintenance-status', 65000));
}

void init();
