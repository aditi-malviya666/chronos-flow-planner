// Chronos Flow - Client Application State & Interactions

const API_BASE = '/api';

// Auth State (New)
let authToken = localStorage.getItem('chronos_token') || null;
let authUser = localStorage.getItem('chronos_user') || null;

async function authenticatedFetch(url, options = {}) {
  if (!options.headers) {
    options.headers = {};
  }
  if (authToken) {
    options.headers['Authorization'] = `Bearer ${authToken}`;
  }
  if (options.body && !options.headers['Content-Type']) {
    options.headers['Content-Type'] = 'application/json';
  }
  
  try {
    const res = await fetch(url, options);
    if (res.status === 401 || res.status === 403) {
      logoutUser();
      throw new Error('Unauthorized');
    }
    return res;
  } catch (err) {
    console.error('authenticatedFetch error:', err);
    throw err;
  }
}

function checkAuth() {
  const modal = document.getElementById('auth-modal');
  const userDisplay = document.getElementById('user-display-name');
  
  if (!authToken) {
    modal.style.display = 'flex';
    if (userDisplay) userDisplay.textContent = 'Not logged in';
  } else {
    modal.style.display = 'none';
    if (userDisplay) userDisplay.textContent = `👤 ${authUser}`;
    initApp();
  }
}

function logoutUser() {
  authToken = null;
  authUser = null;
  localStorage.removeItem('chronos_token');
  localStorage.removeItem('chronos_user');
  
  stopAmbientSound();
  
  // Clear lists
  const container = document.getElementById('task-list-days-container');
  if (container) container.innerHTML = '';
  
  checkAuth();
}

async function initApp() {
  await loadCalendars();
  await switchTab('agenda');
  
  if (!state.reminderCheckInterval) {
    state.reminderCheckInterval = setInterval(checkReminders, 15000);
  }
}

// Application State
let state = {
  activeTab: 'agenda', // agenda, habits, roadmap
  calendars: [],
  tasks: [],
  habits: [],
  goals: [],
  activeCalendars: new Set(), // Set of calendar IDs to display in columns
  startDate: new Date(new Date().setDate(new Date().getDate() - 1)), // Start from Yesterday for context
  reminderCheckInterval: null,
  triggeredReminders: new Set(), // Track reminders already fired today
  
  // New features state
  activeTheme: 'space',
  activeJournalDate: null, // YYYY-MM-DD
  journalSaveTimeoutId: null,
  pomoTimeRemaining: 1500, // 25 minutes in seconds
  pomoTimerId: null,
  pomoMode: 'focus', // focus, break
  pomoSoundMuted: false,
};

// Web Audio API Synthesizer for Premium Sound Effects
const Sound = {
  ctx: null,
  init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  },
  playComplete() {
    this.init();
    const now = this.ctx.currentTime;
    // Ascending major arpeggio chime (C5 -> E5 -> G5 -> C6)
    this.playTone(523.25, 0.08, now, 'sine', 0.1);
    this.playTone(659.25, 0.08, now + 0.06, 'sine', 0.1);
    this.playTone(783.99, 0.08, now + 0.12, 'sine', 0.1);
    this.playTone(1046.50, 0.3, now + 0.18, 'sine', 0.15);
  },
  playReminder() {
    this.init();
    const now = this.ctx.currentTime;
    // Pulsing warning double chime (A5)
    this.playTone(880.00, 0.12, now, 'triangle', 0.15);
    this.playTone(880.00, 0.25, now + 0.18, 'triangle', 0.15);
  },
  playPomoEnd() {
    this.init();
    const now = this.ctx.currentTime;
    // High-pitched triple alert chime (E6 -> A6 -> E7)
    this.playTone(1318.51, 0.1, now, 'sine', 0.1);
    this.playTone(1760.00, 0.1, now + 0.1, 'sine', 0.1);
    this.playTone(2637.02, 0.3, now + 0.2, 'sine', 0.15);
  },
  playPomoTick() {
    if (state.pomoSoundMuted) return;
    this.init();
    const now = this.ctx.currentTime;
    // Soft click tone
    this.playTone(1500, 0.02, now, 'sine', 0.02);
  },
  playTone(frequency, duration, startTime, type = 'sine', volume = 0.1) {
    try {
      const osc = this.ctx.createOscillator();
      const gainNode = this.ctx.createGain();
      
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, startTime);
      
      gainNode.gain.setValueAtTime(volume, startTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, startTime + duration);
      
      osc.connect(gainNode);
      gainNode.connect(this.ctx.destination);
      
      osc.start(startTime);
      osc.stop(startTime + duration);
    } catch (error) {
      console.warn('Audio Context blocked or failed:', error);
    }
  }
};

// Initialize Application
document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  initTheme();
  initPomodoro();
  loadBackdropSettings();
  requestNotificationPermission();
  
  // Set default journal date to today
  state.activeJournalDate = formatDateISO(new Date());
  
  // Force clean body click to resume AudioContext if browser suspends it
  document.body.addEventListener('click', () => {
    Sound.init();
  }, { once: true });
  
  // Check user session status on start
  checkAuth();
});

// Setup Event Listeners
function setupEventListeners() {
  // Tab Switcher
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const tab = e.currentTarget.dataset.tab;
      switchTab(tab);
    });
  });

  // Daily Agenda View Navigations
  document.getElementById('btn-prev-week').addEventListener('click', () => adjustDate(-7));
  document.getElementById('btn-next-week').addEventListener('click', () => adjustDate(7));
  document.getElementById('btn-today').addEventListener('click', () => {
    state.startDate = new Date(new Date().setDate(new Date().getDate() - 1)); // start from yesterday
    refreshGrid();
  });

  // Modal Open Buttons
  document.getElementById('btn-new-task').addEventListener('click', () => openTaskModal());
  document.getElementById('btn-close-task-modal').addEventListener('click', closeTaskModal);
  document.getElementById('btn-cancel-task').addEventListener('click', closeTaskModal);
  
  document.getElementById('btn-add-calendar').addEventListener('click', openCalendarModal);
  document.getElementById('btn-close-calendar-modal').addEventListener('click', closeCalendarModal);
  document.getElementById('btn-cancel-calendar').addEventListener('click', closeCalendarModal);
  
  document.getElementById('btn-new-habit').addEventListener('click', openHabitModal);
  document.getElementById('btn-close-habit-modal').addEventListener('click', closeHabitModal);
  document.getElementById('btn-cancel-habit').addEventListener('click', closeHabitModal);

  document.getElementById('btn-new-goal').addEventListener('click', () => openGoalModal());
  document.getElementById('btn-close-goal-modal').addEventListener('click', closeGoalModal);
  document.getElementById('btn-cancel-goal').addEventListener('click', closeGoalModal);

  // Forms Submissions
  document.getElementById('task-form').addEventListener('submit', handleTaskSubmit);
  document.getElementById('calendar-form').addEventListener('submit', handleCalendarSubmit);
  document.getElementById('habit-form').addEventListener('submit', handleHabitSubmit);
  document.getElementById('goal-form').addEventListener('submit', handleGoalSubmit);
  
  // Modal auxiliary events
  document.getElementById('btn-delete-task').addEventListener('click', handleTaskDelete);
  document.getElementById('btn-delete-goal').addEventListener('click', handleGoalDelete);
  
  document.getElementById('btn-clear-reminder').addEventListener('click', () => {
    document.getElementById('task-reminder').value = '';
    showToast('Reminder cleared', 'info');
  });

  // Live Goal Progress Value label sync
  const goalProgressRange = document.getElementById('goal-progress');
  const goalProgressLabel = document.getElementById('goal-progress-num');
  goalProgressRange.addEventListener('input', (e) => {
    goalProgressLabel.textContent = e.target.value;
  });

  // Theme selector dropdown
  document.getElementById('theme-select').addEventListener('change', (e) => {
    setTheme(e.target.value);
  });

  // Journal auto-saver
  const journalInput = document.getElementById('sidebar-journal-textarea');
  journalInput.addEventListener('input', () => {
    setJournalSaveStatus('saving');
    if (state.journalSaveTimeoutId) clearTimeout(state.journalSaveTimeoutId);
    state.journalSaveTimeoutId = setTimeout(saveActiveJournal, 1000); // 1 second debounce
  });

  // Pomodoro custom setter (New)
  document.getElementById('btn-pomo-custom-set').addEventListener('click', handleCustomPomoSet);

  // Custom Kanban Column Header Rename (New)
  const customColHeader = document.getElementById('custom-column-header-container');
  if (customColHeader) {
    customColHeader.addEventListener('click', async () => {
      // Check for incomplete goals under 'two_weeks' timeframe
      const twoWeeksGoals = state.goals.filter(g => g.timeframe === 'two_weeks');
      const hasIncompleteGoals = twoWeeksGoals.some(g => g.status !== 'achieved');
      
      if (hasIncompleteGoals) {
        showToast('Cannot rename column header. Complete all goals in this column first! 🔒', 'warning');
        return;
      }
      
      const currentTitle = document.getElementById('lbl-custom-column-title').textContent;
      const newTitle = prompt('Enter a new name for this column:', currentTitle);
      if (newTitle && newTitle.trim() !== '') {
        try {
          const res = await authenticatedFetch(`${API_BASE}/settings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: 'custom_column_header', value: newTitle.trim() })
          });
          if (!res.ok) throw new Error();
          showToast('Column header renamed successfully!', 'success');
          await loadGoals(); // Reload settings and re-render board!
        } catch (err) {
          console.error('Error saving setting:', err);
          showToast('Failed to save renamed header', 'error');
        }
      }
    });
  }

  // Wallpaper Select and Blur Slider (New)
  document.getElementById('wallpaper-select').addEventListener('change', applyBackdropSettings);
  document.getElementById('blur-slider').addEventListener('input', applyBackdropSettings);
  
  // Ambient Sound controls (New)
  document.getElementById('btn-ambient-none').addEventListener('click', (e) => {
    stopAmbientSound();
    setActiveAmbientBtn('btn-ambient-none');
    showToast('Ambient sounds stopped', 'info');
  });
  
  document.getElementById('btn-ambient-rain').addEventListener('click', (e) => {
    playAmbientRain();
    setActiveAmbientBtn('btn-ambient-rain');
    showToast('Playing Rain Ambience', 'info');
  });
  
  document.getElementById('btn-ambient-waves').addEventListener('click', (e) => {
    playAmbientWaves();
    setActiveAmbientBtn('btn-ambient-waves');
    showToast('Playing Ocean Waves Ambient', 'info');
  });
  
  document.getElementById('btn-ambient-campfire').addEventListener('click', (e) => {
    playAmbientCampfire();
    setActiveAmbientBtn('btn-ambient-campfire');
    showToast('Playing Cozy Campfire Ambient', 'info');
  });
  
  document.getElementById('btn-ambient-chimes').addEventListener('click', (e) => {
    playAmbientHarmony();
    setActiveAmbientBtn('btn-ambient-chimes');
    showToast('Playing Cozy Harmony Ambient', 'info');
  });
  
  document.getElementById('btn-ambient-space').addEventListener('click', (e) => {
    playAmbientSpace();
    setActiveAmbientBtn('btn-ambient-space');
    showToast('Playing Deep Space Ambient', 'info');
  });
  
  // Add Goal Milestone (New)
  document.getElementById('btn-goal-milestone-add').addEventListener('click', async () => {
    const goalId = parseInt(document.getElementById('goal-id').value);
    if (!goalId) return;
    
    const titleInput = document.getElementById('goal-milestone-new-title');
    const title = titleInput.value.trim();
    if (!title) return;
    
    try {
      const res = await authenticatedFetch(`${API_BASE}/goals/${goalId}/milestones`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title })
      });
      if (!res.ok) throw new Error();
      
      titleInput.value = '';
      
      const newMilestone = await res.json();
      const updatedMilestones = [...currentGoalMilestones, newMilestone];
      const newProgress = Math.round((updatedMilestones.filter(x => x.status === 'completed').length / updatedMilestones.length) * 100);
      const newGoalStatus = newProgress === 100 ? 'achieved' : 'active';
      
      const g = state.goals.find(x => x.id === goalId);
      if (g) {
        await authenticatedFetch(`${API_BASE}/goals/${goalId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: g.title,
            description: g.description,
            timeframe: g.timeframe,
            target_date: g.target_date,
            color: g.color,
            status: newGoalStatus,
            progress: newProgress
          })
        });
      }
      
      await loadGoalMilestones(goalId);
      await loadGoals();
    } catch (err) {
      showToast('Failed to add milestone', 'error');
    }
  });

  // Weekly Accomplishment Report Modals triggers (New)
  document.getElementById('btn-weekly-report').addEventListener('click', generateWeeklyReport);
  document.getElementById('btn-close-weekly-report-modal').addEventListener('click', () => {
    document.getElementById('weekly-report-modal').classList.remove('active');
  });
  document.getElementById('btn-close-weekly-report-modal-btn').addEventListener('click', () => {
    document.getElementById('weekly-report-modal').classList.remove('active');
  });

  // --- Auth View Toggles & Form Submissions (New) ---
  const linkShowRegister = document.getElementById('link-show-register');
  const linkShowLogin = document.getElementById('link-show-login');
  const loginView = document.getElementById('auth-login-view');
  const registerView = document.getElementById('auth-register-view');
  
  if (linkShowRegister) {
    linkShowRegister.addEventListener('click', (e) => {
      e.preventDefault();
      loginView.style.display = 'none';
      registerView.style.display = 'block';
    });
  }
  
  if (linkShowLogin) {
    linkShowLogin.addEventListener('click', (e) => {
      e.preventDefault();
      registerView.style.display = 'none';
      loginView.style.display = 'block';
    });
  }
  
  // Login Form Submission
  const formLogin = document.getElementById('form-login');
  if (formLogin) {
    formLogin.addEventListener('submit', async (e) => {
      e.preventDefault();
      const usernameInput = document.getElementById('login-username');
      const passwordInput = document.getElementById('login-password');
      const errorDiv = document.getElementById('login-error');
      
      errorDiv.textContent = '';
      
      try {
        const res = await fetch(`${API_BASE}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: usernameInput.value.trim(),
            password: passwordInput.value
          })
        });
        
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Login failed');
        }
        
        authToken = data.token;
        authUser = data.username;
        localStorage.setItem('chronos_token', authToken);
        localStorage.setItem('chronos_user', authUser);
        
        usernameInput.value = '';
        passwordInput.value = '';
        
        showToast(`Welcome back, ${authUser}!`, 'success');
        checkAuth();
      } catch (err) {
        errorDiv.textContent = err.message;
        showToast('Login failed', 'error');
      }
    });
  }
  
  // Register Form Submission
  const formRegister = document.getElementById('form-register');
  if (formRegister) {
    formRegister.addEventListener('submit', async (e) => {
      e.preventDefault();
      const usernameInput = document.getElementById('register-username');
      const emailInput = document.getElementById('register-email');
      const passwordInput = document.getElementById('register-password');
      const errorDiv = document.getElementById('register-error');
      
      errorDiv.textContent = '';
      
      try {
        const res = await fetch(`${API_BASE}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: usernameInput.value.trim(),
            email: emailInput.value.trim(),
            password: passwordInput.value
          })
        });
        
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Registration failed');
        }
        
        authToken = data.token;
        authUser = data.username;
        localStorage.setItem('chronos_token', authToken);
        localStorage.setItem('chronos_user', authUser);
        
        usernameInput.value = '';
        emailInput.value = '';
        passwordInput.value = '';
        
        showToast(`Account created! Welcome, ${authUser}!`, 'success');
        checkAuth();
      } catch (err) {
        errorDiv.textContent = err.message;
        showToast('Registration failed', 'error');
      }
    });
  }
  
  // Logout Button
  const btnLogout = document.getElementById('btn-logout');
  if (btnLogout) {
    btnLogout.addEventListener('click', (e) => {
      logoutUser();
      showToast('Logged out successfully', 'info');
    });
  }
}

// Tab Switching router
async function switchTab(tabName) {
  state.activeTab = tabName;
  
  // 1. Update tab button classes
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  
  // 2. Update visible panels
  document.querySelectorAll('.view-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `view-${tabName}`);
  });
  
  // 3. Update header actions visibility
  document.querySelectorAll('.context-actions').forEach(actions => {
    actions.classList.add('hidden');
  });
  const contextActions = document.getElementById(`${tabName}-actions`);
  if (contextActions) contextActions.classList.remove('hidden');

  // 4. Update sidebar visibility panels
  const agendaSidebar = document.getElementById('sidebar-filters-container');
  const habitsSidebar = document.getElementById('sidebar-habits-container');
  const journalSidebar = document.getElementById('sidebar-journal-container');
  
  if (tabName === 'habits') {
    agendaSidebar.classList.add('hidden');
    habitsSidebar.classList.remove('hidden');
    journalSidebar.classList.add('hidden');
  } else if (tabName === 'logs') {
    agendaSidebar.classList.add('hidden');
    habitsSidebar.classList.add('hidden');
    journalSidebar.classList.remove('hidden'); // Show journal so user can type on logs tab!
  } else if (tabName === 'roadmap') {
    agendaSidebar.classList.add('hidden');
    habitsSidebar.classList.add('hidden');
    journalSidebar.classList.add('hidden');
  } else {
    agendaSidebar.classList.remove('hidden');
    habitsSidebar.classList.add('hidden');
    journalSidebar.classList.remove('hidden');
  }

  // 5. Fetch and render context data
  if (tabName === 'agenda') {
    await refreshGrid();
  } else if (tabName === 'habits') {
    await loadHabits();
  } else if (tabName === 'roadmap') {
    await loadGoals();
  } else if (tabName === 'logs') {
    await loadJournalHistory();
  }
  
  updateGlobalStatsRing();
}

// Load Calendars List
async function loadCalendars() {
  try {
    const resCal = await authenticatedFetch(`${API_BASE}/calendars`);
    state.calendars = await resCal.json();
    
    // Default active columns: all calendars
    state.activeCalendars.clear();
    state.calendars.forEach(cal => state.activeCalendars.add(cal.id));

    renderCalendarFilters();
    populateCalendarDropdowns();
  } catch (err) {
    console.error('Error loading calendars:', err);
    showToast('Failed to load calendar categories', 'error');
  }
}

// --- Theme Selector Logic ---
function initTheme() {
  const savedTheme = localStorage.getItem('chronos-theme') || 'space';
  setTheme(savedTheme);
}

function setTheme(themeName) {
  state.activeTheme = themeName;
  document.body.className = `theme-${themeName}`;
  document.getElementById('theme-select').value = themeName;
  localStorage.setItem('chronos-theme', themeName);
}

// --- Daily Journal Logic ---
async function loadJournalForDate(dateStr) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/journal/${dateStr}`);
    const data = await res.json();
    
    const textarea = document.getElementById('sidebar-journal-textarea');
    textarea.value = data.content || '';
    
    // Update journal status bar details
    const cleanDate = new Date(dateStr);
    const dateLabel = document.querySelector('.sidebar-journal-panel h3');
    const isToday = dateStr === formatDateISO(new Date());
    dateLabel.textContent = `Daily Log (${isToday ? 'Today' : cleanDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })})`;
    
    setJournalSaveStatus('saved');
  } catch (err) {
    console.error('Error loading journal:', err);
  }
}

async function saveActiveJournal() {
  const content = document.getElementById('sidebar-journal-textarea').value;
  const date = state.activeJournalDate;
  
  try {
    const res = await authenticatedFetch(`${API_BASE}/journal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date, content })
    });
    if (!res.ok) throw new Error();
    setJournalSaveStatus('saved');
  } catch (err) {
    console.error('Failed to save journal:', err);
    setJournalSaveStatus('error');
    showToast('Failed to auto-save journal', 'error');
  }
}

function setJournalSaveStatus(status) {
  const indicator = document.getElementById('journal-save-status');
  indicator.className = `save-status-indicator ${status}`;
  if (status === 'saving') {
    indicator.textContent = 'Saving...';
  } else if (status === 'saved') {
    indicator.textContent = 'Synced';
  } else if (status === 'error') {
    indicator.textContent = 'Retry Error';
  }
}

// --- Daily Agenda Logic (Tab 1) ---

async function refreshGrid() {
  const days = getDaysArray();
  const startStr = formatDateISO(days[0]);
  const endStr = formatDateISO(days[days.length - 1]);

  try {
    // Reload active journal date
    await loadJournalForDate(state.activeJournalDate);

    const resTasks = await authenticatedFetch(`${API_BASE}/tasks?start_date=${startStr}&end_date=${endStr}`);
    state.tasks = await resTasks.json();
    
    renderGrid(days);
    updateGlobalStatsRing();
  } catch (err) {
    console.error('Error refreshing tasks grid:', err);
    showToast('Failed to fetch tasks', 'error');
  }
}

function getDaysArray() {
  const arr = [];
  const current = new Date(state.startDate);
  for (let i = 0; i < 7; i++) {
    arr.push(new Date(current));
    current.setDate(current.getDate() + 1);
  }
  return arr;
}

function renderCalendarFilters() {
  const list = document.getElementById('calendar-filter-list');
  list.innerHTML = '';
  
  state.calendars.forEach(cal => {
    const isActive = state.activeCalendars.has(cal.id);
    const li = document.createElement('li');
    li.className = `calendar-item ${isActive ? 'active' : ''}`;
    li.dataset.id = cal.id;
    
    li.innerHTML = `
      <div class="calendar-item-info">
        <span class="color-indicator" style="color: ${cal.color}; background-color: ${cal.color}"></span>
        <span class="calendar-name">${escapeHTML(cal.name)}</span>
      </div>
      <div class="calendar-item-actions">
        <button class="calendar-delete-btn" title="Delete group">
          <i class="fa-solid fa-trash-can"></i>
        </button>
      </div>
    `;
    
    li.addEventListener('click', (e) => {
      if (e.target.closest('.calendar-delete-btn')) return;
      
      if (state.activeCalendars.has(cal.id)) {
        if (state.activeCalendars.size > 1) {
          state.activeCalendars.delete(cal.id);
        } else {
          showToast('At least one calendar column must be visible', 'warning');
          return;
        }
      } else {
        state.activeCalendars.add(cal.id);
      }
      li.classList.toggle('active');
      refreshGrid();
    });
    
    li.querySelector('.calendar-delete-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (confirm(`Delete category "${cal.name}"? This deletes all associated tasks!`)) {
        await deleteCalendar(cal.id);
      }
    });

    list.appendChild(li);
  });
}

function populateCalendarDropdowns() {
  const select = document.getElementById('task-calendar');
  select.innerHTML = '';
  state.calendars.forEach(cal => {
    const opt = document.createElement('option');
    opt.value = cal.id;
    opt.textContent = cal.name;
    select.appendChild(opt);
  });
}

function renderGrid(days) {
  const headerRow = document.getElementById('grid-header-row');
  const gridBody = document.getElementById('grid-body');
  
  headerRow.innerHTML = '<th class="date-col-header">Dates</th>';
  gridBody.innerHTML = '';
  
  const visibleCalendars = state.calendars.filter(cal => state.activeCalendars.has(cal.id));
  visibleCalendars.forEach(cal => {
    const th = document.createElement('th');
    th.innerHTML = `<span class="color-indicator" style="color: ${cal.color}; background-color: ${cal.color}"></span> ${escapeHTML(cal.name)}`;
    headerRow.appendChild(th);
  });
  
  days.forEach(day => {
    const row = document.createElement('tr');
    const dayStr = formatDateISO(day);
    const friendlyDate = getFriendlyDateInfo(day);
    
    const dateTh = document.createElement('td');
    dateTh.className = `date-row-header ${state.activeJournalDate === dayStr ? 'grid-active-date' : ''}`;
    dateTh.style.cursor = 'pointer';
    dateTh.title = 'Click to view/edit journal notes for this date';
    dateTh.dataset.date = dayStr;
    
    dateTh.innerHTML = `
      <div class="date-badge">
        <span class="date-day-num">${day.getDate()}</span>
        <span class="date-day-name">${day.toLocaleDateString('en-US', { weekday: 'short' })}</span>
      </div>
      ${friendlyDate.label ? `<span class="date-label ${friendlyDate.labelClass}">${friendlyDate.label}</span>` : ''}
    `;
    
    // Row click toggles active journal date
    dateTh.addEventListener('click', () => {
      // Save current journal text before switching
      if (state.journalSaveTimeoutId) {
        clearTimeout(state.journalSaveTimeoutId);
        saveActiveJournal();
      }
      state.activeJournalDate = dayStr;
      
      // Update highlights
      document.querySelectorAll('.date-row-header').forEach(el => el.classList.remove('grid-active-date'));
      dateTh.classList.add('grid-active-date');
      
      loadJournalForDate(dayStr);
    });
    
    row.appendChild(dateTh);
    
    visibleCalendars.forEach(cal => {
      const td = document.createElement('td');
      td.className = 'grid-cell';
      td.dataset.date = dayStr;
      td.dataset.calendarId = cal.id;
      
      // Load and sort cell tasks (Focus Tasks are prioritized and rendered at the top)
      const tasksInCell = state.tasks
        .filter(t => t.due_date === dayStr && t.calendar_id === cal.id)
        .sort((a, b) => (b.is_focus || 0) - (a.is_focus || 0));
      
      const listContainer = document.createElement('div');
      listContainer.className = 'task-list-container';
      
      tasksInCell.forEach(task => {
        const card = createTaskCardElement(task, cal.color);
        listContainer.appendChild(card);
      });
      
      td.appendChild(listContainer);
      
      const addTrigger = document.createElement('button');
      addTrigger.className = 'cell-add-trigger';
      addTrigger.innerHTML = '<i class="fa-solid fa-plus"></i>';
      addTrigger.title = 'Add task here';
      addTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        openTaskModal({ date: dayStr, calendar_id: cal.id });
      });
      td.appendChild(addTrigger);
      
      row.appendChild(td);
    });
    
    gridBody.appendChild(row);
  });
}

function createTaskCardElement(task, color) {
  const card = document.createElement('div');
  const isFocus = task.is_focus === 1;
  
  card.className = `task-card ${task.status === 'completed' ? 'completed' : ''} ${isFocus ? 'is-focus' : ''}`;
  card.style.setProperty('--calendar-color', color);
  card.dataset.id = task.id;
  
  const hasReminder = task.reminder_time ? true : false;
  const isDue = hasReminder && isReminderDue(task.due_date, task.reminder_time);
  
  card.innerHTML = `
    <div class="task-header">
      <div class="task-checkbox-container">
        <input type="checkbox" class="task-checkbox" ${task.status === 'completed' ? 'checked' : ''}>
      </div>
      <span class="task-title">
        ${isFocus ? '<span style="color: #ffd700; margin-right: 4px;">★</span>' : ''}
        ${escapeHTML(task.title)}
      </span>
    </div>
    ${task.description ? `<div class="task-body">${escapeHTML(task.description)}</div>` : ''}
    <div class="task-footer">
      ${hasReminder ? `
        <span class="reminder-badge ${isDue && task.status !== 'completed' ? 'due' : ''}">
          <i class="fa-solid fa-bell"></i> ${task.reminder_time}
        </span>
      ` : '<span></span>'}
      ${task.status !== 'pending' ? `
        <span class="status-badge ${task.status}">
          ${task.status === 'in-progress' ? 'In Progress' : 'Completed'}
        </span>
      ` : ''}
    </div>
  `;
  
  const checkbox = card.querySelector('.task-checkbox');
  checkbox.addEventListener('click', async (e) => {
    e.stopPropagation();
    const newStatus = checkbox.checked ? 'completed' : 'pending';
    if (newStatus === 'completed') Sound.playComplete();
    await updateTaskStatus(task.id, newStatus);
  });
  
  card.addEventListener('click', () => openTaskModal(task));
  return card;
}

async function updateTaskStatus(id, status) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/tasks/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    if (!res.ok) throw new Error();
    showToast(`Task marked as ${status}`, 'success');
    await refreshGrid();
  } catch (err) {
    showToast('Failed to update task', 'error');
  }
}

// --- Habits Space Logic (Tab 2) ---

async function loadHabits() {
  try {
    const res = await authenticatedFetch(`${API_BASE}/habits`);
    state.habits = await res.json();
    
    renderHabitDaysHeader();
    renderHabitsList();
    updateHabitSidebarStats();
    await renderWeeklyReviewChart();
  } catch (err) {
    console.error('Error loading habits:', err);
    showToast('Failed to load habits data', 'error');
  }
}

function getHabitDatesArray() {
  const dates = [];
  const today = new Date();
  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    dates.push(d);
  }
  return dates;
}

function renderHabitDaysHeader() {
  const container = document.getElementById('habit-days-header');
  container.innerHTML = '';
  
  const dates = getHabitDatesArray();
  const todayStr = formatDateISO(new Date());
  
  dates.forEach(d => {
    const dStr = formatDateISO(d);
    const div = document.createElement('div');
    div.className = `habit-day-header-item ${dStr === todayStr ? 'today' : ''}`;
    div.innerHTML = `
      <small>${d.toLocaleDateString('en-US', { weekday: 'short' })}</small>
      <span>${d.getDate()}</span>
    `;
    container.appendChild(div);
  });
}

function renderHabitsList() {
  const container = document.getElementById('habits-list');
  container.innerHTML = '';
  const dates = getHabitDatesArray();
  
  if (state.habits.length === 0) {
    container.innerHTML = `
      <div class="empty-state-card" style="text-align: center; padding: 40px; color: var(--text-muted);">
        <i class="fa-solid fa-bolt" style="font-size: 32px; margin-bottom: 12px; display: block;"></i>
        <p>No habits configured. Create a habit to start tracking streaks!</p>
      </div>
    `;
    return;
  }
  
  state.habits.forEach(habit => {
    const streak = calculateStreak(habit.logs);
    const row = document.createElement('div');
    row.className = 'habit-row';
    
    const infoDiv = document.createElement('div');
    infoDiv.className = 'habit-name-col habit-row-info';
    infoDiv.innerHTML = `
      <span class="color-indicator" style="color: ${habit.color}; background-color: ${habit.color}"></span>
      <h4>${escapeHTML(habit.name)}</h4>
      <button class="habit-item-delete-btn" title="Delete habit">
        <i class="fa-solid fa-trash-can"></i>
      </button>
    `;
    infoDiv.querySelector('.habit-item-delete-btn').addEventListener('click', async () => {
      if (confirm(`Delete habit "${habit.name}"?`)) {
        await deleteHabit(habit.id);
      }
    });
    row.appendChild(infoDiv);
    
    const daysContainer = document.createElement('div');
    daysContainer.className = 'habit-days-cols';
    
    dates.forEach(d => {
      const dStr = formatDateISO(d);
      const isLogged = habit.logs.includes(dStr);
      
      const btn = document.createElement('button');
      btn.className = `habit-check-circle ${isLogged ? 'completed' : ''}`;
      btn.style.setProperty('--habit-color', habit.color);
      btn.title = `${habit.name} - ${isLogged ? 'Completed' : 'Pending'} on ${dStr}`;
      
      btn.addEventListener('click', async () => {
        if (!isLogged) Sound.playComplete();
        await toggleHabitComplete(habit.id, dStr);
      });
      
      daysContainer.appendChild(btn);
    });
    row.appendChild(daysContainer);
    
    const streakDiv = document.createElement('div');
    streakDiv.className = 'habit-streak-col';
    streakDiv.innerHTML = `
      <span class="habit-streak-display">${streak > 0 ? `🔥 ${streak}d` : '0d'}</span>
    `;
    row.appendChild(streakDiv);
    container.appendChild(row);
  });
}

function calculateStreak(logs) {
  if (!logs || logs.length === 0) return 0;
  
  // Sort logs descending (latest date first)
  const sortedLogs = [...logs].sort((a, b) => new Date(b) - new Date(a));
  
  // Start from the most recent logged date
  let checkDate = new Date(sortedLogs[0]);
  let streak = 0;
  
  while (true) {
    const checkStr = formatDateISO(checkDate);
    if (sortedLogs.includes(checkStr)) {
      streak++;
      checkDate.setDate(checkDate.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

async function toggleHabitComplete(habitId, date) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/habits/${habitId}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date })
    });
    if (!res.ok) throw new Error();
    await loadHabits();
    updateGlobalStatsRing();
  } catch (err) {
    showToast('Failed to toggle habit', 'error');
  }
}

async function deleteHabit(id) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/habits/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error();
    showToast('Habit deleted', 'success');
    await loadHabits();
  } catch (err) {
    showToast('Failed to delete habit', 'error');
  }
}

function updateHabitSidebarStats() {
  document.getElementById('total-habits-tracked').textContent = state.habits.length;
  
  let totalStreaks = 0;
  state.habits.forEach(h => {
    totalStreaks += calculateStreak(h.logs);
  });
  
  const avg = state.habits.length > 0 ? Math.round(totalStreaks / state.habits.length) : 0;
  document.getElementById('average-weekly-streak').textContent = `🔥 ${avg}d`;
}

// Render weekly bar review chart inside habits sidebar
async function renderWeeklyReviewChart() {
  const chart = document.getElementById('weekly-review-bar-chart');
  const labels = document.getElementById('weekly-review-chart-labels');
  chart.innerHTML = '';
  labels.innerHTML = '';
  
  const dates = getHabitDatesArray(); // 7 days ending with today
  const startStr = formatDateISO(dates[0]);
  const endStr = formatDateISO(dates[dates.length - 1]);
  
  try {
    // Fetch tasks for the past 7 days to calculate stats
    const resTasks = await authenticatedFetch(`${API_BASE}/tasks?start_date=${startStr}&end_date=${endStr}`);
    const pastTasks = await resTasks.json();
    
    dates.forEach(d => {
      const dStr = formatDateISO(d);
      
      // Calculate tasks completed on this day
      const dTasks = pastTasks.filter(t => t.due_date === dStr);
      const dTasksCompleted = dTasks.filter(t => t.status === 'completed').length;
      const dTasksTotal = dTasks.length;
      
      // Calculate habits completed on this day
      let dHabitsCompleted = 0;
      let dHabitsTotal = state.habits.length;
      state.habits.forEach(h => {
        if (h.logs.includes(dStr)) dHabitsCompleted++;
      });
      
      const completed = dTasksCompleted + dHabitsCompleted;
      const total = dTasksTotal + dHabitsTotal;
      
      const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
      
      // Build HTML Bar
      const container = document.createElement('div');
      container.className = 'weekly-bar-container';
      
      const bar = document.createElement('div');
      bar.className = 'weekly-bar';
      bar.dataset.percent = percent;
      
      // Animates on draw
      setTimeout(() => {
        bar.style.height = `${percent}%`;
      }, 50);
      
      container.appendChild(bar);
      chart.appendChild(container);
      
      // Build Label
      const lbl = document.createElement('span');
      lbl.textContent = d.toLocaleDateString('en-US', { weekday: 'narrow' });
      labels.appendChild(lbl);
    });
  } catch (err) {
    console.error('Error drawing chart:', err);
  }
}

// --- Long-Term Roadmap Logic (Tab 3) ---

let settings = {};
async function loadSettings() {
  try {
    const res = await authenticatedFetch(`${API_BASE}/settings`);
    settings = await res.json();
    
    // Apply custom column header title if set
    const customTitle = settings['custom_column_header'] || 'Within 2 Weeks';
    const titleEl = document.getElementById('lbl-custom-column-title');
    if (titleEl) titleEl.textContent = customTitle;
    
    // Also update the select dropdown option inside the Goal Modal!
    const selectOpt = document.getElementById('opt-custom-column-title');
    if (selectOpt) selectOpt.textContent = customTitle;
  } catch (err) {
    console.error('Error loading settings:', err);
  }
}

async function loadGoals() {
  try {
    await loadSettings(); // Load custom column headers first!
    const res = await authenticatedFetch(`${API_BASE}/goals`);
    state.goals = await res.json();
    renderRoadmapBoard();
  } catch (err) {
    console.error('Error loading goals:', err);
    showToast('Failed to load long-term goals', 'error');
  }
}

function renderRoadmapBoard() {
  const timeframes = ['week', 'two_weeks', 'month', 'year', 'future'];
  
  // Calculate locks status for the two_weeks column
  const twoWeeksGoals = state.goals.filter(g => g.timeframe === 'two_weeks');
  const hasIncompleteGoals = twoWeeksGoals.some(g => g.status !== 'achieved');
  
  // Update the lock indicator icon on the custom column header
  const lockIcon = document.getElementById('custom-column-lock-icon');
  if (lockIcon) {
    if (hasIncompleteGoals) {
      lockIcon.innerHTML = '<i class="fa-solid fa-lock" style="color: var(--accent-rose);" title="Locked: Complete all goals in this column to rename"></i>';
    } else {
      lockIcon.innerHTML = '<i class="fa-solid fa-lock-open" style="color: var(--accent-green);" title="Unlocked: Click to rename heading!"></i>';
    }
  }
  
  timeframes.forEach(tf => {
    const colContainer = document.getElementById(`cards-${tf}`);
    const badge = document.getElementById(`badge-${tf}`);
    colContainer.innerHTML = '';
    
    const tfGoals = state.goals.filter(g => g.timeframe === tf);
    badge.textContent = tfGoals.length;
    
    if (tfGoals.length === 0) {
      colContainer.innerHTML = `
        <div class="empty-column-state" style="text-align: center; border: 1px dashed var(--border-glass); border-radius: var(--radius-md); padding: 24px; color: var(--text-muted); font-size: 11px;">
          No active goals
        </div>
      `;
      return;
    }
    
    tfGoals.forEach(goal => {
      const card = createGoalCardElement(goal);
      colContainer.appendChild(card);
    });
  });
}

function createGoalCardElement(goal) {
  const card = document.createElement('div');
  card.className = `goal-card ${goal.status === 'achieved' ? 'completed' : ''}`;
  card.style.setProperty('--goal-color', goal.color);
  
  const hasTarget = goal.target_date ? true : false;
  card.innerHTML = `
    <div class="goal-card-header">
      <div style="display: flex; align-items: center; gap: 8px; flex-grow: 1;">
        <button class="goal-check-btn ${goal.status === 'achieved' ? 'completed' : ''}" title="Toggle Achievement">
          <i class="fa-solid ${goal.status === 'achieved' ? 'fa-circle-check' : 'fa-circle'}"></i>
        </button>
        <h4 class="goal-card-title">${escapeHTML(goal.title)}</h4>
      </div>
      <span class="goal-status-tag ${goal.status}">
        ${goal.status === 'achieved' ? 'Achieved 🏆' : 'Active'}
      </span>
    </div>
    ${goal.description ? `<p class="goal-card-desc">${escapeHTML(goal.description)}</p>` : ''}
    
    <div class="goal-progress-container">
      <div class="goal-progress-header">
        <span>Progress</span>
        <span>${goal.progress}%</span>
      </div>
      <div class="goal-progress-bar">
        <div class="goal-progress-fill" style="width: ${goal.progress}%"></div>
      </div>
    </div>
    
    ${hasTarget ? `
      <div class="goal-card-meta">
        <span class="goal-target-date">
          <i class="fa-regular fa-calendar"></i> Target: ${goal.target_date}
        </span>
      </div>
    ` : ''}
  `;
  
  const checkBtn = card.querySelector('.goal-check-btn');
  checkBtn.addEventListener('click', async (e) => {
    e.stopPropagation(); // Stop edit modal from triggering
    
    const newStatus = goal.status === 'achieved' ? 'active' : 'achieved';
    const newProgress = newStatus === 'achieved' ? 100 : 0;
    
    if (newStatus === 'achieved') Sound.playComplete();
    
    try {
      const res = await authenticatedFetch(`${API_BASE}/goals/${goal.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: goal.title,
          description: goal.description,
          timeframe: goal.timeframe,
          target_date: goal.target_date,
          color: goal.color,
          status: newStatus,
          progress: newProgress
        })
      });
      
      if (!res.ok) throw new Error();
      showToast(newStatus === 'achieved' ? 'Goal achieved! 🏆' : 'Goal marked as active', 'success');
      await loadGoals();
    } catch (err) {
      console.error('Error toggling goal:', err);
      showToast('Failed to update goal', 'error');
    }
  });
  
  card.addEventListener('click', () => openGoalModal(goal));
  return card;
}

// --- Global Progress Ring Calculator (Combined Tasks + Habits) ---
function updateGlobalStatsRing() {
  const todayStr = formatDateISO(new Date());
  
  let todayTasks = state.tasks.filter(t => t.due_date === todayStr);
  let tasksCompleted = todayTasks.filter(t => t.status === 'completed').length;
  let tasksTotal = todayTasks.length;
  
  let habitsCompleted = 0;
  let habitsTotal = state.habits.length;
  state.habits.forEach(h => {
    if (h.logs.includes(todayStr)) habitsCompleted++;
  });
  
  const totalCompleted = tasksCompleted + habitsCompleted;
  const totalItems = tasksTotal + habitsTotal;
  
  const percent = totalItems > 0 ? Math.round((totalCompleted / totalItems) * 100) : 0;
  
  document.getElementById('stat-completed').textContent = totalCompleted;
  document.getElementById('stat-pending').textContent = totalItems - totalCompleted;
  document.getElementById('global-progress-percent').textContent = `${percent}%`;
  
  const circle = document.getElementById('global-progress-circle');
  const radius = circle.r.baseVal.value;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;
  
  circle.style.strokeDasharray = `${circumference} ${circumference}`;
  circle.style.strokeDashoffset = offset;
}

// --- Pomodoro Focus Timer Logic ---
function initPomodoro() {
  const playBtn = document.getElementById('btn-pomo-play');
  const pauseBtn = document.getElementById('btn-pomo-pause');
  const resetBtn = document.getElementById('btn-pomo-reset');
  const soundBtn = document.getElementById('btn-pomo-sound');

  playBtn.addEventListener('click', startPomodoro);
  pauseBtn.addEventListener('click', pausePomodoro);
  resetBtn.addEventListener('click', resetPomodoro);
  soundBtn.addEventListener('click', togglePomoSound);

  // Settings Buttons
  document.querySelectorAll('.pomo-set-btn').forEach(btn => {
    if (btn.id === 'btn-pomo-custom-set') return; // Filter out custom Set button from generic toggle clicks
    btn.addEventListener('click', (e) => {
      document.querySelectorAll('.pomo-set-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      const seconds = parseInt(btn.dataset.time);
      const mode = btn.dataset.mode;
      
      setPomoMode(mode, seconds);
    });
  });
}

function setPomoMode(mode, seconds) {
  pausePomodoro();
  state.pomoMode = mode;
  state.pomoTimeRemaining = seconds;
  
  const label = document.getElementById('pomo-mode-label');
  label.className = `pomo-badge ${mode}`;
  label.textContent = mode === 'focus' ? 'Focus' : 'Break';
  
  updatePomoDisplay();
}

function startPomodoro() {
  Sound.init();
  if (state.pomoTimerId) return;

  document.getElementById('btn-pomo-play').classList.add('hidden');
  document.getElementById('btn-pomo-pause').classList.remove('hidden');

  state.pomoTimerId = setInterval(() => {
    state.pomoTimeRemaining--;
    Sound.playPomoTick();
    updatePomoDisplay();

    if (state.pomoTimeRemaining <= 0) {
      clearInterval(state.pomoTimerId);
      state.pomoTimerId = null;
      
      // Play Alarm sound, Toast and Notification
      Sound.playPomoEnd();
      showToast(`Pomodoro session complete! Time for a ${state.pomoMode === 'focus' ? 'break' : 'session'}.`, 'success', 8000);
      triggerDesktopNotification(`⏱️ Pomodoro Session Complete`, `Time for a ${state.pomoMode === 'focus' ? 'break' : 'session'}!`);
      
      // Auto toggle mode
      if (state.pomoMode === 'focus') {
        const breakBtn = document.querySelector('.pomo-set-btn[data-mode="break"]');
        if (breakBtn) breakBtn.click();
      } else {
        const focusBtn = document.querySelector('.pomo-set-btn[data-mode="focus"]');
        if (focusBtn) focusBtn.click();
      }
    }
  }, 1000);
}

function pausePomodoro() {
  if (state.pomoTimerId) {
    clearInterval(state.pomoTimerId);
    state.pomoTimerId = null;
  }
  document.getElementById('btn-pomo-play').classList.remove('hidden');
  document.getElementById('btn-pomo-pause').classList.add('hidden');
  
  // Clear title timer prefix
  document.title = originalTitle;
}

function resetPomodoro() {
  const activeBtn = document.querySelector('.pomo-set-btn.active');
  if (activeBtn) {
    const seconds = parseInt(activeBtn.dataset.time);
    setPomoMode(activeBtn.dataset.mode, seconds);
  } else {
    // If custom duration was used, re-calculate it or fall back to 25m
    const hoursInput = document.getElementById('pomo-custom-hours').value;
    const minsInput = document.getElementById('pomo-custom-mins').value;
    const hours = parseInt(hoursInput) || 0;
    const mins = parseInt(minsInput) || 25;
    const totalSeconds = (hours * 3600) + (mins * 60);
    setPomoMode('focus', totalSeconds);
  }
}

function togglePomoSound() {
  state.pomoSoundMuted = !state.pomoSoundMuted;
  const icon = document.querySelector('#btn-pomo-sound i');
  if (state.pomoSoundMuted) {
    icon.className = 'fa-solid fa-bell-slash';
    showToast('Timer ticks muted', 'info');
  } else {
    icon.className = 'fa-solid fa-bell';
    showToast('Timer ticks unmuted', 'info');
  }
}

function updatePomoDisplay() {
  const hours = Math.floor(state.pomoTimeRemaining / 3600);
  const mins = Math.floor((state.pomoTimeRemaining % 3600) / 60);
  const secs = state.pomoTimeRemaining % 60;
  
  let timeStr = '';
  if (hours > 0) {
    timeStr = `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  } else {
    timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  
  document.getElementById('pomo-time').textContent = timeStr;
  
  // If running, append timer to browser tab title
  if (state.pomoTimerId) {
    document.title = `(${timeStr}) ${originalTitle}`;
  } else {
    document.title = originalTitle;
  }
}

// --- Form Submissions Handlers ---

// Task Form
async function handleTaskSubmit(e) {
  e.preventDefault();
  
  const id = document.getElementById('task-id').value;
  const title = document.getElementById('task-name').value;
  const description = document.getElementById('task-desc').value;
  const calendar_id = parseInt(document.getElementById('task-calendar').value);
  const due_date = document.getElementById('task-date').value;
  const status = document.getElementById('task-status').value;
  const reminder_time = document.getElementById('task-reminder').value || null;
  const is_focus = document.getElementById('task-is-focus').checked;

  const payload = { title, description, calendar_id, due_date, status, reminder_time, is_focus };
  
  try {
    let res;
    if (id) {
      res = await authenticatedFetch(`${API_BASE}/tasks/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Task updated successfully', 'success');
    } else {
      res = await authenticatedFetch(`${API_BASE}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Task created successfully', 'success');
    }
    
    if (!res.ok) throw new Error();
    closeTaskModal();
    await refreshGrid();
  } catch (err) {
    showToast('Failed to save task', 'error');
  }
}

async function handleTaskDelete() {
  const id = document.getElementById('task-id').value;
  if (!id) return;
  
  if (confirm('Delete this task?')) {
    try {
      const res = await authenticatedFetch(`${API_BASE}/tasks/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast('Task deleted', 'success');
      closeTaskModal();
      await refreshGrid();
    } catch (err) {
      showToast('Failed to delete task', 'error');
    }
  }
}

// Calendar Form
async function handleCalendarSubmit(e) {
  e.preventDefault();
  
  const name = document.getElementById('calendar-name').value;
  const description = document.getElementById('calendar-desc').value;
  const color = document.querySelector('input[name="calendar-color"]:checked').value;
  
  try {
    const res = await authenticatedFetch(`${API_BASE}/calendars`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color, description })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Failed to create group', 'error');
      return;
    }
    showToast(`Created calendar group "${name}"`, 'success');
    closeCalendarModal();
    await loadCalendars();
    await refreshGrid();
  } catch (err) {
    showToast('Error creating calendar group', 'error');
  }
}

async function deleteCalendar(id) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/calendars/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error();
    showToast('Calendar group deleted', 'success');
    await loadCalendars();
    await refreshGrid();
  } catch (err) {
    showToast('Failed to delete group', 'error');
  }
}

// Habit Form
async function handleHabitSubmit(e) {
  e.preventDefault();
  
  const name = document.getElementById('habit-name').value;
  const color = document.querySelector('input[name="habit-color"]:checked').value;
  
  try {
    const res = await authenticatedFetch(`${API_BASE}/habits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Failed to create habit', 'error');
      return;
    }
    showToast(`Created habit "${name}"`, 'success');
    closeHabitModal();
    await loadHabits();
  } catch (err) {
    showToast('Error creating habit', 'error');
  }
}

// Goal Form
async function handleGoalSubmit(e) {
  e.preventDefault();
  
  const id = document.getElementById('goal-id').value;
  const title = document.getElementById('goal-name').value;
  const description = document.getElementById('goal-desc').value;
  const timeframe = document.getElementById('goal-timeframe').value;
  const target_date = document.getElementById('goal-target').value || null;
  const progress = parseInt(document.getElementById('goal-progress').value);
  const status = document.getElementById('goal-status').value;
  const color = document.querySelector('input[name="goal-color"]:checked').value;

  const payload = { title, description, timeframe, progress, status, color, target_date };
  
  try {
    let res;
    if (id) {
      res = await authenticatedFetch(`${API_BASE}/goals/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Goal updated', 'success');
    } else {
      res = await authenticatedFetch(`${API_BASE}/goals`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      showToast('Goal added to roadmap', 'success');
    }
    if (!res.ok) throw new Error();
    closeGoalModal();
    await loadGoals();
  } catch (err) {
    showToast('Failed to save goal', 'error');
  }
}

async function handleGoalDelete() {
  const id = document.getElementById('goal-id').value;
  if (!id) return;
  
  if (confirm('Delete this long-term goal?')) {
    try {
      const res = await authenticatedFetch(`${API_BASE}/goals/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      showToast('Goal deleted', 'success');
      closeGoalModal();
      await loadGoals();
    } catch (err) {
      showToast('Failed to delete goal', 'error');
    }
  }
}

// --- Modals Toggles ---

function openTaskModal(prefilledOrTask = null) {
  const modal = document.getElementById('task-modal');
  const title = document.getElementById('modal-title');
  const deleteBtn = document.getElementById('btn-delete-task');
  
  document.getElementById('task-form').reset();
  document.getElementById('task-id').value = '';
  document.getElementById('task-is-focus').checked = false;
  
  if (prefilledOrTask && prefilledOrTask.id) {
    title.textContent = 'Edit Task';
    deleteBtn.classList.remove('hidden');
    
    document.getElementById('task-id').value = prefilledOrTask.id;
    document.getElementById('task-name').value = prefilledOrTask.title;
    document.getElementById('task-desc').value = prefilledOrTask.description || '';
    document.getElementById('task-calendar').value = prefilledOrTask.calendar_id;
    document.getElementById('task-date').value = prefilledOrTask.due_date;
    document.getElementById('task-status').value = prefilledOrTask.status;
    document.getElementById('task-reminder').value = prefilledOrTask.reminder_time || '';
    document.getElementById('task-is-focus').checked = prefilledOrTask.is_focus === 1;
  } else {
    title.textContent = 'New Task';
    deleteBtn.classList.add('hidden');
    
    const dateInput = document.getElementById('task-date');
    if (prefilledOrTask && prefilledOrTask.date) {
      dateInput.value = prefilledOrTask.date;
      document.getElementById('task-calendar').value = prefilledOrTask.calendar_id;
    } else {
      dateInput.value = formatDateISO(new Date());
    }
  }
  
  modal.classList.add('active');
}

function closeTaskModal() {
  document.getElementById('task-modal').classList.remove('active');
}

function openCalendarModal() {
  document.getElementById('calendar-form').reset();
  document.getElementById('calendar-modal').classList.add('active');
}

function closeCalendarModal() {
  document.getElementById('calendar-modal').classList.remove('active');
}

function openHabitModal() {
  document.getElementById('habit-form').reset();
  document.getElementById('habit-modal').classList.add('active');
}

function closeHabitModal() {
  document.getElementById('habit-modal').classList.remove('active');
}

function openGoalModal(goal = null) {
  const modal = document.getElementById('goal-modal');
  const title = document.getElementById('goal-modal-title');
  const deleteBtn = document.getElementById('btn-delete-goal');
  
  document.getElementById('goal-form').reset();
  document.getElementById('goal-id').value = '';
  document.getElementById('goal-progress-num').textContent = '0';
  
  if (goal) {
    title.textContent = 'Edit Goal';
    deleteBtn.classList.remove('hidden');
    
    document.getElementById('goal-id').value = goal.id;
    document.getElementById('goal-name').value = goal.title;
    document.getElementById('goal-desc').value = goal.description || '';
    document.getElementById('goal-timeframe').value = goal.timeframe;
    document.getElementById('goal-target').value = goal.target_date || '';
    document.getElementById('goal-progress').value = goal.progress;
    document.getElementById('goal-progress-num').textContent = goal.progress;
    document.getElementById('goal-status').value = goal.status;
    
    const radio = document.querySelector(`input[name="goal-color"][value="${goal.color}"]`);
    if (radio) radio.checked = true;
    
    // Load milestones checklist
    document.getElementById('goal-milestones-container').classList.remove('hidden');
    loadGoalMilestones(goal.id);
  } else {
    title.textContent = 'Add Goal';
    deleteBtn.classList.add('hidden');
    // Hide milestones checklist for new goals to prevent database conflicts
    document.getElementById('goal-milestones-container').classList.add('hidden');
  }
  
  modal.classList.add('active');
}

function closeGoalModal() {
  document.getElementById('goal-modal').classList.remove('active');
}

// Adjust starting date for grid pagination
function adjustDate(daysOffset) {
  state.startDate.setDate(state.startDate.getDate() + daysOffset);
  refreshGrid();
}

// --- Reminders Checks ---

function checkReminders() {
  const now = new Date();
  const todayStr = formatDateISO(now);
  const currentTimeStr = now.toTimeString().substring(0, 5); // "HH:MM"
  
  state.tasks.forEach(task => {
    if (task.status !== 'completed' && task.due_date === todayStr && task.reminder_time) {
      const reminderKey = `${task.id}-${task.reminder_time}`;
      
      if (task.reminder_time === currentTimeStr && !state.triggeredReminders.has(reminderKey)) {
        state.triggeredReminders.add(reminderKey);
        
        showToast(`⏰ REMINDER: ${task.title}`, 'warning', 10000);
        Sound.playReminder();
        triggerDesktopNotification(`⏰ Task Reminder`, task.title);
        pulsateTabTitle(`⏰ Reminder: ${task.title}`);
      }
    }
  });
}

let originalTitle = document.title;
let titlePulsateInterval = null;
function pulsateTabTitle(message) {
  if (titlePulsateInterval) clearInterval(titlePulsateInterval);
  
  let toggle = false;
  titlePulsateInterval = setInterval(() => {
    document.title = toggle ? message : originalTitle;
    toggle = !toggle;
  }, 1000);
  
  window.addEventListener('focus', () => {
    clearInterval(titlePulsateInterval);
    document.title = originalTitle;
  }, { once: true });
}

function isReminderDue(dueDateStr, reminderTimeStr) {
  const now = new Date();
  const todayStr = formatDateISO(now);
  if (dueDateStr < todayStr) return true;
  if (dueDateStr > todayStr) return false;
  
  const currentTimeStr = now.toTimeString().substring(0, 5);
  return reminderTimeStr <= currentTimeStr;
}

// --- Utility Helpers ---

function formatDateISO(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getFriendlyDateInfo(date) {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const tomorrow = new Date();
  tomorrow.setDate(today.getDate() + 1);
  
  const dateStr = formatDateISO(date);
  
  if (dateStr === formatDateISO(today)) {
    return { label: 'Today', labelClass: 'today' };
  } else if (dateStr === formatDateISO(yesterday)) {
    return { label: 'Yesterday', labelClass: 'yesterday' };
  } else if (dateStr === formatDateISO(tomorrow)) {
    return { label: 'Tomorrow', labelClass: 'tomorrow' };
  }
  return { label: null, labelClass: '' };
}

function showToast(message, type = 'info', duration = 5000) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast`;
  toast.style.borderLeftColor = `var(--accent-${type === 'info' ? 'blue' : type})`;
  
  let iconClass = 'fa-circle-info';
  if (type === 'success') iconClass = 'fa-circle-check';
  if (type === 'warning') iconClass = 'fa-triangle-exclamation';
  if (type === 'error') iconClass = 'fa-circle-xmark';
  
  toast.innerHTML = `
    <div class="toast-icon ${type}">
      <i class="fa-solid ${iconClass}"></i>
    </div>
    <div class="toast-content">
      <div class="toast-title">${type.toUpperCase()}</div>
      <div class="toast-message">${escapeHTML(message)}</div>
    </div>
    <button class="toast-close">&times;</button>
    <div class="toast-progress"></div>
  `;
  container.appendChild(toast);
  
  toast.querySelector('.toast-close').addEventListener('click', () => removeToast(toast));
  const removeTimer = setTimeout(() => removeToast(toast), duration);
  toast.dataset.timerId = removeTimer;
}

function removeToast(toast) {
  if (toast.classList.contains('removing')) return;
  clearTimeout(toast.dataset.timerId);
  toast.classList.add('removing');
  toast.addEventListener('animationend', () => {
    toast.remove();
  });
}

function escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// Pomodoro Custom Duration Setter (New)
function handleCustomPomoSet() {
  const hoursInput = document.getElementById('pomo-custom-hours').value;
  const minsInput = document.getElementById('pomo-custom-mins').value;
  
  const hours = parseInt(hoursInput) || 0;
  const mins = parseInt(minsInput) || 0;
  
  if (hours === 0 && mins === 0) {
    showToast('Please set a valid duration', 'warning');
    return;
  }
  
  if (mins < 0 || mins > 59) {
    showToast('Minutes must be between 0 and 59', 'warning');
    return;
  }
  
  const totalSeconds = (hours * 3600) + (mins * 60);
  
  // Clear active quick buttons classes
  document.querySelectorAll('.pomo-set-btn').forEach(b => b.classList.remove('active'));
  
  setPomoMode('focus', totalSeconds);
  showToast(`Timer set to custom time: ${hours > 0 ? `${hours}h ` : ''}${mins}m`, 'success');
}

// Fetch and render reflections history list (New)
async function loadJournalHistory() {
  const container = document.getElementById('logs-history-list');
  container.innerHTML = '';
  
  try {
    const res = await authenticatedFetch(`${API_BASE}/journal`);
    const logs = await res.json();
    
    if (logs.length === 0) {
      container.innerHTML = `
        <div class="empty-state-card" style="text-align: center; padding: 60px; color: var(--text-muted); border: 1px dashed var(--border-glass); border-radius: var(--radius-lg);">
          <i class="fa-solid fa-book" style="font-size: 36px; margin-bottom: 12px; display: block; color: var(--text-muted);"></i>
          <p>No journal entries found. Switch to the Daily Agenda and start writing reflections to build your history log!</p>
        </div>
      `;
      return;
    }
    
    logs.forEach(log => {
      // Parse date 'YYYY-MM-DD'
      const dateParts = log.date.split('-');
      const year = dateParts[0];
      const monthNum = parseInt(dateParts[1]) - 1;
      const dayNum = dateParts[2];
      
      const dateObj = new Date(year, monthNum, dayNum);
      const monthName = dateObj.toLocaleDateString('en-US', { month: 'short' });
      
      const card = document.createElement('div');
      card.className = 'log-history-card';
      
      card.innerHTML = `
        <div class="log-history-date-col">
          <div class="log-history-date-badge">
            <span class="log-history-day-num">${dayNum}</span>
            <span class="log-history-day-month">${monthName}</span>
            <span class="log-history-year">${year}</span>
          </div>
        </div>
        <div class="log-history-text-col">${escapeHTML(log.content)}</div>
        <div class="log-history-actions-col">
          <button class="secondary-btn btn-go-to-date" data-date="${log.date}">
            <i class="fa-solid fa-calendar-day"></i> View Date
          </button>
        </div>
      `;
      
      // Go to date details in grid
      card.querySelector('.btn-go-to-date').addEventListener('click', async () => {
        state.activeJournalDate = log.date;
        
        // Re-align starting week grid date to contain target journal log date
        const targetDate = new Date(year, monthNum, dayNum);
        state.startDate = new Date(targetDate.setDate(targetDate.getDate() - 1)); // start from yesterday of that date
        
        await switchTab('agenda');
        
        // Visual focus trigger
        const cell = document.querySelector(`.date-row-header[data-date="${log.date}"]`);
        if (cell) {
          cell.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
      
      container.appendChild(card);
    });
  } catch (err) {
    console.error('Error loading journal history:', err);
    showToast('Failed to fetch reflections logs history', 'error');
  }
}

// --- Goal Milestones Logic (New) ---

let currentGoalMilestones = [];

async function loadGoalMilestones(goalId) {
  try {
    const res = await authenticatedFetch(`${API_BASE}/goals/${goalId}/milestones`);
    currentGoalMilestones = await res.json();
    renderGoalMilestonesList(goalId);
  } catch (err) {
    console.error('Error loading milestones:', err);
  }
}

function renderGoalMilestonesList(goalId) {
  const container = document.getElementById('goal-milestones-list');
  container.innerHTML = '';
  
  if (currentGoalMilestones.length === 0) {
    container.innerHTML = `<small style="color: var(--text-muted); font-size: 11px;">No milestones added yet.</small>`;
    document.getElementById('goal-progress').disabled = false;
    return;
  }
  
  document.getElementById('goal-progress').disabled = true;
  
  const completed = currentGoalMilestones.filter(m => m.status === 'completed').length;
  const progressPercent = Math.round((completed / currentGoalMilestones.length) * 100);
  
  document.getElementById('goal-progress').value = progressPercent;
  document.getElementById('goal-progress-num').textContent = progressPercent;
  
  currentGoalMilestones.forEach(m => {
    const item = document.createElement('div');
    item.className = 'milestone-item';
    
    const isComp = m.status === 'completed';
    item.innerHTML = `
      <button type="button" class="milestone-check-btn ${isComp ? 'completed' : ''}" title="Toggle Milestone">
        <i class="fa-solid ${isComp ? 'fa-circle-check' : 'fa-circle'}"></i>
      </button>
      <span class="milestone-title-text ${isComp ? 'completed' : ''}">${escapeHTML(m.title)}</span>
      <button type="button" class="milestone-delete-btn" title="Delete Milestone"><i class="fa-solid fa-trash-can"></i></button>
    `;
    
    item.querySelector('.milestone-check-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      const newStatus = m.status === 'completed' ? 'pending' : 'completed';
      if (newStatus === 'completed') Sound.playComplete();
      
      try {
        const res = await authenticatedFetch(`${API_BASE}/milestones/${m.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: newStatus })
        });
        if (!res.ok) throw new Error();
        
        const newCompleted = currentGoalMilestones.map(x => x.id === m.id ? { ...x, status: newStatus } : x).filter(x => x.status === 'completed').length;
        const newProgress = Math.round((newCompleted / currentGoalMilestones.length) * 100);
        const newGoalStatus = newProgress === 100 ? 'achieved' : 'active';
        
        const g = state.goals.find(x => x.id === goalId);
        if (g) {
          await authenticatedFetch(`${API_BASE}/goals/${goalId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: g.title,
              description: g.description,
              timeframe: g.timeframe,
              target_date: g.target_date,
              color: g.color,
              status: newGoalStatus,
              progress: newProgress
            })
          });
        }
        
        await loadGoalMilestones(goalId);
        await loadGoals();
      } catch (err) {
        showToast('Failed to toggle milestone', 'error');
      }
    });
    
    item.querySelector('.milestone-delete-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        const res = await authenticatedFetch(`${API_BASE}/milestones/${m.id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error();
        showToast('Milestone deleted', 'success');
        
        const remainingMilestones = currentGoalMilestones.filter(x => x.id !== m.id);
        const newProgress = remainingMilestones.length > 0 
          ? Math.round((remainingMilestones.filter(x => x.status === 'completed').length / remainingMilestones.length) * 100)
          : 0;
        const newGoalStatus = newProgress === 100 && remainingMilestones.length > 0 ? 'achieved' : 'active';
        
        const g = state.goals.find(x => x.id === goalId);
        if (g) {
          await authenticatedFetch(`${API_BASE}/goals/${goalId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: g.title,
              description: g.description,
              timeframe: g.timeframe,
              target_date: g.target_date,
              color: g.color,
              status: newGoalStatus,
              progress: newProgress
            })
          });
        }
        
        await loadGoalMilestones(goalId);
        await loadGoals();
      } catch (err) {
        showToast('Failed to delete milestone', 'error');
      }
    });
    
    container.appendChild(item);
  });
}

// --- Web Audio API Focus Soundscapes Synthesizer (New) ---

let ambientSource = null;
let ambientLFO = null;

function stopAmbientSound() {
  if (ambientSource) {
    try { ambientSource.stop(); } catch(e){}
    ambientSource = null;
  }
  if (ambientLFO) {
    try { ambientLFO.stop(); } catch(e){}
    ambientLFO = null;
  }
}

function setActiveAmbientBtn(id) {
  document.querySelectorAll('.ambient-audio-btn').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById(id);
  if (btn) btn.classList.add('active');
}

function playAmbientRain() {
  Sound.init();
  stopAmbientSound();
  
  const ctx = Sound.ctx;
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    output[i] = Math.random() * 2 - 1;
  }
  
  const whiteNoise = ctx.createBufferSource();
  whiteNoise.buffer = noiseBuffer;
  whiteNoise.loop = true;
  
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1600; // Raised frequency from 1000 to 1600 for clear mid-frequency raindrop patterns
  
  const gain = ctx.createGain();
  gain.gain.value = 0.28; // Increased gain from 0.08 to 0.28 for proper audibility on laptop speakers
  
  whiteNoise.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  
  whiteNoise.start();
  ambientSource = whiteNoise;
}

function playAmbientWaves() {
  Sound.init();
  stopAmbientSound();
  
  const ctx = Sound.ctx;
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  
  // Generate pink noise for a deeper, more soothing wave sound
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    output[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
    output[i] *= 0.11; // normalize
    b6 = white * 0.115926;
  }
  
  const pinkNoise = ctx.createBufferSource();
  pinkNoise.buffer = noiseBuffer;
  pinkNoise.loop = true;
  
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 350;
  
  // Slow LFO to sweep filter cutoff (water movement)
  const lfoFreq = ctx.createOscillator();
  lfoFreq.frequency.value = 0.08; // ~12-second wave period
  const lfoFreqGain = ctx.createGain();
  lfoFreqGain.gain.value = 220; // Sweeps between 130Hz and 570Hz
  
  // Slow LFO to modulate volume (wave swell and fade)
  const lfoVolume = ctx.createOscillator();
  lfoVolume.frequency.value = 0.08;
  const lfoVolumeGain = ctx.createGain();
  lfoVolumeGain.gain.value = 0.07; // Swells volume between 0.03 and 0.17
  
  const mainGain = ctx.createGain();
  mainGain.gain.value = 0.1; // Base volume
  
  lfoFreq.connect(lfoFreqGain);
  lfoFreqGain.connect(filter.frequency);
  
  lfoVolume.connect(lfoVolumeGain);
  lfoVolumeGain.connect(mainGain.gain);
  
  pinkNoise.connect(filter);
  filter.connect(mainGain);
  mainGain.connect(ctx.destination);
  
  lfoFreq.start();
  lfoVolume.start();
  pinkNoise.start();
  
  ambientSource = pinkNoise;
  ambientLFO = {
    stop() {
      try { lfoFreq.stop(); } catch(e){}
      try { lfoVolume.stop(); } catch(e){}
    }
  };
}

function playAmbientCampfire() {
  Sound.init();
  stopAmbientSound();
  
  const ctx = Sound.ctx;
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  
  // Generate brown noise for cozy crackling fireplace low-frequency hum
  let lastOut = 0.0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    output[i] = (lastOut + (0.02 * white)) / 1.02;
    lastOut = output[i];
    output[i] *= 3.5;
  }
  
  const brownNoise = ctx.createBufferSource();
  brownNoise.buffer = noiseBuffer;
  brownNoise.loop = true;
  
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 220;
  
  const mainGain = ctx.createGain();
  mainGain.gain.value = 0.35;
  
  brownNoise.connect(filter);
  filter.connect(mainGain);
  mainGain.connect(ctx.destination);
  
  // Crackle trigger scheduler using random impulse oscillators
  const crackleInterval = setInterval(() => {
    if (!ambientSource) {
      clearInterval(crackleInterval);
      return;
    }
    // Randomly schedule crackle pop impulses (40% chance every 100ms)
    if (Math.random() > 0.6) {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(100 + Math.random() * 1200, now);
      
      gainNode.gain.setValueAtTime(0.015 + Math.random() * 0.04, now);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + 0.015 + Math.random() * 0.035);
      
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.06);
    }
  }, 100);
  
  brownNoise.start();
  ambientSource = brownNoise;
  ambientLFO = {
    stop() {
      clearInterval(crackleInterval);
    }
  };
}

function playAmbientSpace() {
  Sound.init();
  stopAmbientSound();
  
  const ctx = Sound.ctx;
  
  // 1. Generate brown noise for the deep warm cabin background rumble
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  let lastOut = 0.0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    output[i] = (lastOut + (0.02 * white)) / 1.02;
    lastOut = output[i];
    output[i] *= 3.5;
  }
  
  const brownNoise = ctx.createBufferSource();
  brownNoise.buffer = noiseBuffer;
  brownNoise.loop = true;
  
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'lowpass';
  noiseFilter.frequency.value = 250; // Keep rumble warm and low
  
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.15;
  
  brownNoise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(ctx.destination);
  
  // 2. Synthesize deep beating chorused space cabin hum (soothing hums)
  const osc1 = ctx.createOscillator();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(150, ctx.currentTime); // Warm 150Hz hum
  
  const osc2 = ctx.createOscillator();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(150.4, ctx.currentTime); // 0.4Hz beating for rich chorus
  
  const oscGain1 = ctx.createGain();
  oscGain1.gain.value = 0.08;
  
  const oscGain2 = ctx.createGain();
  oscGain2.gain.value = 0.04;
  
  osc1.connect(oscGain1);
  oscGain1.connect(ctx.destination);
  
  osc2.connect(oscGain2);
  oscGain2.connect(ctx.destination);
  
  osc1.start();
  osc2.start();
  brownNoise.start();
  
  ambientSource = brownNoise;
  ambientLFO = {
    stop() {
      try { osc1.stop(); } catch(e){}
      try { osc2.stop(); } catch(e){}
    }
  };
}

let harmonyInterval = null;

function playAmbientHarmony() {
  Sound.init();
  stopAmbientSound();
  
  const ctx = Sound.ctx;
  
  // A soft, low-passed noise floor to give it a warm, analog vinyl warmth
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const output = noiseBuffer.getChannelData(0);
  let lastOut = 0.0;
  for (let i = 0; i < bufferSize; i++) {
    const white = Math.random() * 2 - 1;
    output[i] = (lastOut + (0.01 * white)) / 1.01;
    lastOut = output[i];
    output[i] *= 2.0;
  }
  const warmNoise = ctx.createBufferSource();
  warmNoise.buffer = noiseBuffer;
  warmNoise.loop = true;
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'lowpass';
  noiseFilter.frequency.value = 150;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.055; // Increased from 0.035 to 0.055 for a slightly warmer noise floor
  
  warmNoise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  gain = noiseGain;
  noiseGain.connect(ctx.destination);
  warmNoise.start();
  
  // Happy/cozy pentatonic chord progression arpeggiator
  // Chords: Cmaj9 -> Fmaj9 -> G6 -> Cmaj9
  const chords = [
    [130.81, 196.00, 261.63, 329.63, 392.00, 493.88], // C3, G3, C4, E4, G4, B4 (Cmaj7/9)
    [174.61, 261.63, 349.23, 440.00, 523.25, 659.25], // F3, C4, F4, A4, C5, E5 (Fmaj7/9)
    [196.00, 293.66, 392.00, 493.88, 587.33, 783.99], // G3, D4, G4, B4, D5, G5 (G6/9)
    [130.81, 196.00, 261.63, 329.63, 392.00, 493.88], // C3, G3, C4, E4, G4, B4
  ];
  
  let chordIndex = 0;
  let noteIndex = 0;
  
  // Play a very slow, soft note every 2 seconds (2000ms) for a spacious, floating feel
  harmonyInterval = setInterval(() => {
    if (!ambientSource) {
      clearInterval(harmonyInterval);
      return;
    }
    
    const currentChord = chords[chordIndex];
    const freq = currentChord[noteIndex];
    const now = ctx.currentTime;
    
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gainNode = ctx.createGain();
    
    // Triangle wave for warm rhodes/electric piano sound
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    
    // Sine wave detuned slightly for rich chorus beating
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 1.002, now);
    
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(320, now); // Lowered cutoff to 320Hz to remove high-pitched plucky sharpness
    filter.Q.value = 1.0;
    
    // Soft swell envelope: 500ms slow attack rise, warm 0.095 volume (increased for proper audibility), 4.5s decay
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(0.095, now + 0.5); 
    gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 4.5);
    
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(ctx.destination);
    
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 5.0);
    osc2.stop(now + 5.0);
    
    noteIndex++;
    if (noteIndex >= currentChord.length) {
      noteIndex = 0;
      chordIndex = (chordIndex + 1) % chords.length;
    }
  }, 2000);
  
  ambientSource = warmNoise;
  ambientLFO = {
    stop() {
      try { warmNoise.stop(); } catch(e){}
      clearInterval(harmonyInterval);
    }
  };
}

// --- Browser Web Notifications (New) ---

function requestNotificationPermission() {
  if ('Notification' in window) {
    if (Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }
}

function triggerDesktopNotification(title, body) {
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, {
      body: body,
      icon: '/favicon.ico'
    });
  }
}

// --- Glassmorphic Background Customizations (New) ---

function applyBackdropSettings() {
  const wallpaper = document.getElementById('wallpaper-select').value;
  const blurVal = document.getElementById('blur-slider').value;
  
  document.body.className = document.body.className.replace(/\bbg-preset-\d\b/g, '').trim();
  
  if (wallpaper !== 'default') {
    document.body.classList.add(`bg-${wallpaper}`);
  }
  
  document.documentElement.style.setProperty('--glass-blur-amount', `${blurVal}px`);
  document.getElementById('lbl-blur-val').textContent = `${blurVal}px`;
  
  localStorage.setItem('chronos_wallpaper', wallpaper);
  localStorage.setItem('chronos_blur', blurVal);
}

function loadBackdropSettings() {
  const wallpaper = localStorage.getItem('chronos_wallpaper') || 'default';
  const blurVal = localStorage.getItem('chronos_blur') || '15';
  
  const wallSelect = document.getElementById('wallpaper-select');
  const blurSlider = document.getElementById('blur-slider');
  
  if (wallSelect) wallSelect.value = wallpaper;
  if (blurSlider) blurSlider.value = blurVal;
  
  applyBackdropSettings();
}

// --- Weekly Accomplishment Report Calculator (New) ---

async function generateWeeklyReport() {
  const today = new Date();
  const oneWeekAgo = new Date();
  oneWeekAgo.setDate(today.getDate() - 6);
  
  const startStr = formatDateISO(oneWeekAgo);
  const endStr = formatDateISO(today);
  
  // Fetch all tasks from API and filter completed tasks by their actual completion timestamp (completed_at)
  let allTasks = [];
  try {
    const resTasks = await authenticatedFetch(`${API_BASE}/tasks`);
    allTasks = await resTasks.json();
  } catch (err) {
    console.error('Error fetching weekly report tasks:', err);
  }
  
  const weekStart = new Date(oneWeekAgo);
  weekStart.setHours(0,0,0,0);
  const weekEnd = new Date(today);
  weekEnd.setHours(23,59,59,999);
  
  const completedTasks = allTasks.filter(t => {
    if (t.status !== 'completed' || !t.completed_at) return false;
    const compDate = new Date(t.completed_at);
    return compDate >= weekStart && compDate <= weekEnd;
  });
  
  // Calculate total tasks scheduled this week for denominator metrics
  const weekTasks = allTasks.filter(t => t.due_date >= startStr && t.due_date <= endStr);
  
  let habits = [];
  try {
    const resHabits = await authenticatedFetch(`${API_BASE}/habits`);
    habits = await resHabits.json();
  } catch (err) {
    console.error('Error fetching weekly report habits:', err);
  }
  
  // Habits checks count & streaks
  let totalHabitChecks = 0;
  let bestStreak = 0;
  
  const habitsListEl = document.getElementById('report-habits-list');
  habitsListEl.innerHTML = '';
  let completedHabitsCount = 0;
  
  for (const habit of habits) {
    const logs = habit.logs || [];
    const weekLogs = logs.filter(d => d >= startStr && d <= endStr);
    totalHabitChecks += weekLogs.length;
    
    const streak = calculateStreak(logs);
    if (streak > bestStreak) bestStreak = streak;
    
    if (weekLogs.length > 0) {
      completedHabitsCount++;
      const el = document.createElement('div');
      el.innerHTML = `<span class="color-indicator" style="color: ${habit.color}; background-color: ${habit.color}; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px;"></span> <strong>${escapeHTML(habit.name)}</strong>: completed ${weekLogs.length} times`;
      habitsListEl.appendChild(el);
    }
  }
  
  if (completedHabitsCount === 0) {
    habitsListEl.innerHTML = `<span style="color: var(--text-muted);">No habits logged this week yet. Keep building routines!</span>`;
  }
  
  // Fetch achieved long-term goals
  let achievedGoals = [];
  try {
    const resGoals = await authenticatedFetch(`${API_BASE}/goals`);
    const allGoals = await resGoals.json();
    achievedGoals = allGoals.filter(g => g.status === 'achieved');
  } catch (err) {
    console.error('Error fetching weekly report goals:', err);
  }
  
  const goalsListEl = document.getElementById('report-goals-list');
  goalsListEl.innerHTML = '';
  if (achievedGoals.length === 0) {
    goalsListEl.innerHTML = `<span style="color: var(--text-muted);">No goals achieved yet. You will get there!</span>`;
  } else {
    achievedGoals.forEach(g => {
      const el = document.createElement('div');
      el.innerHTML = `<i class="fa-solid fa-trophy" style="color: #ffd700; margin-right: 6px;"></i> <strong>${escapeHTML(g.title)}</strong> (${escapeHTML(g.timeframe === 'two_weeks' ? 'Within 2 Weeks' : g.timeframe === 'week' ? 'This Week' : g.timeframe === 'month' ? 'This Month' : g.timeframe === 'year' ? 'This Year' : 'Future Vision')})`;
      goalsListEl.appendChild(el);
    });
  }
  
  // Weekly Journal entries
  let reflections = [];
  try {
    const res = await authenticatedFetch(`${API_BASE}/journal`);
    const logs = await res.json();
    reflections = logs.filter(j => j.date >= startStr && j.date <= endStr);
  } catch(e){}
  
  // Render report modals metrics
  document.getElementById('report-metric-tasks').textContent = completedTasks.length;
  document.getElementById('report-metric-habits').textContent = totalHabitChecks;
  document.getElementById('report-metric-streak').textContent = `${bestStreak}d`;
  
  // Tasks Accomplishment lists
  const tasksListEl = document.getElementById('report-tasks-list');
  tasksListEl.innerHTML = '';
  if (completedTasks.length === 0) {
    tasksListEl.innerHTML = `<span style="color: var(--text-muted);">No tasks completed this week yet. Keep pushing!</span>`;
  } else {
    completedTasks.forEach(t => {
      const el = document.createElement('div');
      el.innerHTML = `<i class="fa-solid fa-check" style="color: var(--accent-green);"></i> <strong>${escapeHTML(t.title)}</strong>`;
      tasksListEl.appendChild(el);
    });
  }
  
  // Reflections lists
  const reflectionsListEl = document.getElementById('report-reflections-list');
  reflectionsListEl.innerHTML = '';
  if (reflections.length === 0) {
    reflectionsListEl.innerHTML = `<span style="color: var(--text-muted);">No journal entries logged this week. Take a moment to reflect!</span>`;
  } else {
    reflections.forEach(r => {
      const el = document.createElement('div');
      el.style.borderBottom = '1px solid var(--border-glass)';
      el.style.paddingBottom = '6px';
      el.innerHTML = `<span style="font-weight:700; color: var(--accent-purple);">${r.date}:</span> <span style="font-style: italic;">"${escapeHTML(r.content)}"</span>`;
      reflectionsListEl.appendChild(el);
    });
  }
  
  // Generate Markdown report string
  let mdReport = `# Chronos Flow - Weekly Accomplishment Report\n`;
  mdReport += `*Generated on: ${formatDateISO(today)}*\n\n`;
  mdReport += `## 📊 Weekly Metrics\n`;
  mdReport += `- **Completed Tasks**: ${completedTasks.length} / ${weekTasks.length}\n`;
  mdReport += `- **Habits Checked**: ${totalHabitChecks} times\n`;
  mdReport += `- **Top Habit Streak**: 🔥 ${bestStreak} days\n\n`;
  
  mdReport += `## ✅ Completed Tasks\n`;
  if (completedTasks.length === 0) {
    mdReport += `*No tasks completed this week.*\n`;
  } else {
    completedTasks.forEach(t => {
      mdReport += `- [x] ${t.title}\n`;
    });
  }
  mdReport += `\n`;
  
  mdReport += `## 🔁 Habits Logged\n`;
  if (completedHabitsCount === 0) {
    mdReport += `*No habits completed this week.*\n`;
  } else {
    habits.forEach(h => {
      const logs = h.logs || [];
      const weekLogs = logs.filter(d => d >= startStr && d <= endStr);
      if (weekLogs.length > 0) {
        mdReport += `- **${h.name}**: checked ${weekLogs.length} times\n`;
      }
    });
  }
  mdReport += `\n`;
  
  mdReport += `## 🏆 Achieved Long-Term Goals\n`;
  if (achievedGoals.length === 0) {
    mdReport += `*No goals achieved yet.*\n`;
  } else {
    achievedGoals.forEach(g => {
      mdReport += `- **${g.title}** (${g.timeframe})\n`;
    });
  }
  mdReport += `\n`;
  
  // reflections
  mdReport += `## 📝 Reflections & Gratitude\n`;
  if (reflections.length === 0) {
    mdReport += `*No reflections logged this week.*\n`;
  } else {
    reflections.forEach(r => {
      mdReport += `- **${r.date}**: *"${r.content}"*\n`;
    });
  }
  
  // Wire copy clipboard button click
  const btnCopy = document.getElementById('btn-copy-weekly-report');
  btnCopy.onclick = () => {
    navigator.clipboard.writeText(mdReport);
    showToast('Markdown report copied to clipboard!', 'success');
  };
  
  // Open Report Modal
  document.getElementById('weekly-report-modal').classList.add('active');
}
