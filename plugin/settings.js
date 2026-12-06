const strings = {
  zh: {
    title: 'Bili 引擎',
    check: '检查更新',
    checkingBtn: '检查中…',
    bundled: '随包内置',
    local: '本地版本',
    localVersions: '本地版本管理',
    rollback: '恢复此版本',
    active: '使用中',
    protected: '受保护',
    retained: '可恢复',
    cached: '已缓存',
    damaged: '损坏组件',
    remove: '删除',
    confirmDelete: '确认删除',
    confirmRemove: (version, restorable) => restorable
      ? '删除 ' + version + ' 后将无法再从此处恢复该版本。'
      : '确定删除本地组件 ' + version + '？',
    cancel: '取消',
    removed: '已删除所选本地组件。',
    loading: '正在读取组件版本…',
    unavailable: '无法读取当前版本',
    checking: '正在检查上游稳定版…',
    current: version => '已是最新稳定版（' + version + '）。',
    update: version => '更新到 ' + version,
    newer: version => '最新稳定版 ' + version + ' 可以安装。旧版本可在「本地版本管理」中恢复。',
    awaitingBundle: version => '上游已发布 ' + version + '。请更新 Cindy 插件包后再切换引擎。',
    updated: version => '已启用 Bili 引擎 v' + version + '。',
    ahead: latest => '当前版本高于上游最新稳定版（' + latest + '）。',
    checkFailed: '无法检查更新，请稍后重试。',
    failed: '操作未完成，请稍后重试。',
    reverted: '已恢复所选本地版本。',
    automaticRollback: '新版本启动或运行异常，已自动回退到可用版本。',
    guideTitle: '配置与授权说明',
    authLabel: '启用范围',
    authDesc: '伙伴主对话在该伙伴的「主对话插件」中授权。独立任务在该任务的「任务插件」中单独选择 billion-context。',
    configLabel: '压缩配置',
    configDesc: '直接填写所需的压缩选项，例如 preserveRecentMessages。支持 XDG_CONFIG_HOME。未配置时使用上游默认值，修改后在后台进程重启时生效。',
    phases: {
      opening: '正在读取组件状态…',
      validating: '正在校验组件完整性…',
      probing: '正在验证原生折叠能力…',
      'preparing-state': '正在保存回退检查点…',
      activating: '正在启用新版本…',
      'rolling-back': '正在恢复所选版本…',
    },
  },
  en: {
    title: 'Bili Engine',
    check: 'Check for updates',
    checkingBtn: 'Checking…',
    bundled: 'Bundled',
    local: 'Local',
    localVersions: 'Local versions',
    rollback: 'Restore',
    active: 'Active',
    protected: 'Protected',
    retained: 'Restorable',
    cached: 'Cached',
    damaged: 'Damaged component',
    remove: 'Delete',
    confirmDelete: 'Confirm delete',
    confirmRemove: (version, restorable) => restorable
      ? 'Deleting ' + version + ' removes it as a restore option.'
      : 'Delete local component ' + version + '?',
    cancel: 'Cancel',
    removed: 'Deleted the selected local component.',
    loading: 'Reading component version…',
    unavailable: 'Version unavailable',
    checking: 'Checking upstream stable releases…',
    current: version => 'Up to date with the latest stable release (' + version + ').',
    update: version => 'Update to ' + version,
    newer: version => 'The latest stable release, ' + version + ', is ready to install. You can restore the previous version under Local versions.',
    awaitingBundle: version => 'Upstream ' + version + ' is available. Update the Cindy plugin package to switch to this engine version.',
    updated: version => 'Bili Engine v' + version + ' is now active.',
    ahead: latest => 'Current version is newer than the latest stable release (' + latest + ').',
    checkFailed: 'Could not check for updates. Please try again.',
    failed: 'Operation did not complete. Please try again.',
    reverted: 'Restored the selected local version.',
    automaticRollback: 'The newer component failed to start or run. A working version was restored.',
    guideTitle: 'Configuration & Scope',
    authLabel: 'Authorization',
    authDesc: 'For a companion’s main chat, authorize Bili under “Main Chat Plugins”. For a standalone task, select billion-context in that task’s “Task Plugins” menu.',
    configLabel: 'Compression config',
    configDesc: 'Set compression options directly, such as preserveRecentMessages. Supports XDG_CONFIG_HOME. Uses upstream defaults when absent. Reloads after the worker restarts.',
    phases: {
      opening: 'Reading component status…',
      validating: 'Checking component integrity…',
      probing: 'Verifying native folding…',
      'preparing-state': 'Saving rollback checkpoint…',
      activating: 'Enabling new version…',
      'rolling-back': 'Restoring selected version…',
    },
  },
};

const channel = new BroadcastChannel('billion-candy');
const pending = new Map();
let renderMaintenance = () => {};

channel.onmessage = ({ data }) => {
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
      const send = () => channel.postMessage({ from: 'settings', type, reqId, id });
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
  const locale = String(app?.context?.uiLocale ?? app?.context?.locale ?? '');
  const isZh = locale.toLowerCase().startsWith('zh');
  document.documentElement.lang = isZh ? 'zh-CN' : 'en';
  const labels = isZh ? strings.zh : strings.en;

  for (const element of document.querySelectorAll('[data-label]')) {
    element.textContent = labels[element.dataset.label];
  }

  const statusDot = document.querySelector('#status-dot');
  const active = document.querySelector('#active-version');
  const sourceBadge = document.querySelector('#version-source');
  const notice = document.querySelector('#operation');
  const progress = document.querySelector('#progress');
  const check = document.querySelector('#check');
  const update = document.querySelector('#update');
  const versions = document.querySelector('#versions');
  const versionCount = document.querySelector('#version-count');
  const versionList = document.querySelector('#version-list');

  let component = null;
  let updateOffer = null;
  let maintenanceActive = false;
  let busy = false;

  const setNotice = (text, tone = 'info') => {
    if (!text) {
      notice.hidden = true;
      notice.textContent = '';
      notice.removeAttribute('data-tone');
      return;
    }
    notice.hidden = false;
    notice.textContent = text;
    notice.dataset.tone = tone;
  };

  const setActiveDisplay = current => {
    if (current?.version) {
      statusDot.dataset.state = 'ready';
      active.textContent = 'v' + current.version;
      active.classList.remove('is-placeholder');
      sourceBadge.hidden = false;
      sourceBadge.textContent = current.bundled ? labels.bundled : labels.local;
    } else {
      statusDot.dataset.state = 'error';
      active.textContent = labels.unavailable;
      active.classList.add('is-placeholder');
      sourceBadge.hidden = true;
    }
  };

  statusDot.dataset.state = 'loading';
  active.textContent = labels.loading;
  active.classList.add('is-placeholder');

  const setButtonsDisabled = disabled => {
    check.disabled = disabled;
    update.disabled = disabled || update.hidden;
    for (const button of versionList.querySelectorAll('button')) {
      button.disabled = disabled;
    }
  };

  renderMaintenance = state => {
    if (!state) return;
    component = state.component;
    maintenanceActive = state.active;
    progress.hidden = !state.active;
    if (updateOffer && component?.version !== updateOffer.current) {
      updateOffer = null;
      update.hidden = true;
    }
    setButtonsDisabled(busy || state.active);

    if (state.active) {
      statusDot.dataset.state = 'loading';
      setNotice(labels.phases[state.phase] ?? labels.loading, 'info');
      return;
    }

    setActiveDisplay(component);
    renderVersions(state.versions ?? []);

    if (state.error) {
      setNotice(labels.failed, 'error');
    } else if (state.phase === 'updated') {
      setNotice(labels.updated(component.version), 'success');
    } else if (state.phase === 'removed') {
      setNotice(labels.removed, 'success');
    } else if (component?.lastRollback === 'MANUAL_ROLLBACK') {
      setNotice(labels.reverted, 'success');
    } else if (component?.lastRollback) {
      setNotice(labels.automaticRollback, 'warning');
    } else {
      setNotice('');
    }
  };

  function makeButton(label, className, onClick) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.disabled = busy;
    element.addEventListener('click', onClick);
    return element;
  }

  function renderVersions(items) {
    versions.hidden = items.length === 0;
    versionCount.textContent = String(items.length);

    const duplicateVersions = new Set(
      items
        .filter((item, index) => item.version && items.findIndex(other => other.version === item.version) !== index)
        .map(item => item.version)
    );

    versionList.replaceChildren(...items.map(item => {
      const li = document.createElement('li');
      li.className = 'version-item';

      const row = document.createElement('div');
      row.className = 'version-row';

      const info = document.createElement('div');
      info.className = 'version-info';

      const name = item.version ? 'v' + item.version : item.id.slice(0, 8);
      const display = item.version && duplicateVersions.has(item.version) ? name + ' · ' + item.id.slice(0, 8) : name;

      const labelEl = document.createElement('span');
      labelEl.className = item.version ? 'version-label' : 'version-label is-damaged';
      labelEl.textContent = display;

      const badge = document.createElement('span');
      if (item.active) {
        badge.className = 'badge badge-success';
        badge.textContent = labels.active;
      } else if (!item.version) {
        badge.className = 'badge badge-danger';
        badge.textContent = labels.damaged;
      } else if (item.restorable) {
        badge.className = 'badge badge-info';
        badge.textContent = labels.retained;
      } else {
        badge.className = 'badge badge-neutral';
        badge.textContent = labels.cached;
      }

      info.append(labelEl, badge);

      const actions = document.createElement('div');
      actions.className = 'version-actions';

      row.append(info, actions);
      li.append(row);

      let confirmBar = null;
      const closeConfirm = () => {
        confirmBar?.remove();
        confirmBar = null;
      };

      const renderActions = () => {
        closeConfirm();
        actions.replaceChildren();
        if (item.active) {
          const hint = document.createElement('span');
          hint.className = 'protected-hint';
          hint.textContent = labels.protected;
          actions.append(hint);
          return;
        }
        if (item.restorable) {
          actions.append(makeButton(labels.rollback, 'btn btn-sm btn-secondary', () =>
            run(() => ask('rollback-component', 65000, item.id))
          ));
        }
        const deleteBtn = makeButton(labels.remove, 'btn btn-sm btn-ghost-danger', () => {
          if (confirmBar) return;
          confirmBar = document.createElement('div');
          confirmBar.className = 'confirm-bar';

          const message = document.createElement('span');
          message.className = 'confirm-text';
          message.textContent = labels.confirmRemove(display, item.restorable);

          const confirmActions = document.createElement('div');
          confirmActions.className = 'confirm-actions';

          const cancelBtn = makeButton(labels.cancel, 'btn btn-sm btn-secondary', () => {
            closeConfirm();
            deleteBtn.focus();
          });
          const confirmBtn = makeButton(labels.confirmDelete, 'btn btn-sm btn-danger', () =>
            run(() => ask('remove-component', 65000, item.id))
          );

          confirmActions.append(cancelBtn, confirmBtn);
          confirmBar.append(message, confirmActions);
          li.append(confirmBar);
          cancelBtn.focus();
        });
        actions.append(deleteBtn);
      };

      renderActions();
      return li;
    }));
  }

  async function run(action, { checking = false } = {}) {
    if (busy || maintenanceActive) return;
    busy = true;
    setButtonsDisabled(true);
    if (checking) check.textContent = labels.checkingBtn;
    try {
      await action();
    } catch {
      progress.hidden = true;
      setActiveDisplay(component);
      setNotice(labels.failed, 'error');
    } finally {
      busy = false;
      check.textContent = labels.check;
      setButtonsDisabled(maintenanceActive);
    }
  }

  check.addEventListener('click', () => run(async () => {
    updateOffer = null;
    update.hidden = true;
    const state = await ask('maintenance-status', 65000);
    if (!state.ok) return;
    progress.hidden = false;
    setNotice(labels.checking, 'info');
    try {
      const result = await ask('check-upstream');
      if (!result.ok) {
        setNotice(labels.checkFailed, 'error');
      } else if (result.installable && component?.version === state.maintenance.component?.version) {
        updateOffer = { tag: result.tag, current: component.version };
        update.textContent = labels.update(result.tag);
        update.hidden = false;
        setNotice(labels.newer(result.tag), 'info');
      } else if (result.tag === 'v' + component?.version) {
        setNotice(labels.current(result.tag), 'success');
      } else if (result.updateAvailable) {
        setNotice(labels.awaitingBundle(result.tag), 'info');
      } else {
        setNotice(labels.ahead(result.tag), 'info');
      }
    } catch {
      setNotice(labels.checkFailed, 'error');
    } finally {
      progress.hidden = true;
    }
  }, { checking: true }));

  update.addEventListener('click', () => {
    if (updateOffer) void run(() => ask('update-component', 65000, updateOffer.tag));
  });

  void run(() => ask('maintenance-status', 65000));
}

void init();
