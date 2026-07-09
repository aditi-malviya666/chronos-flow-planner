const express = require('express');
const cors = require('cors');
const { createClient } = require('@libsql/client');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'chronos-flow-secret-key-13579';

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// LibSQL (Turso) Wrapper to maintain compatibility with sqlite3 API
class LibSqlWrapper {
  constructor() {
    this.client = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN
    });
  }

  serialize(fn) {
    fn();
  }

  run(sql, params = [], callback) {
    if (typeof params === 'function') {
      callback = params;
      params = [];
    }
    this.client.execute({ sql, args: params }).then(result => {
      const context = {
        lastID: result.lastInsertRowid ? Number(result.lastInsertRowid) : 0,
        changes: result.rowsAffected
      };
      if (callback) callback.call(context, null);
    }).catch(err => {
      if (callback) callback(err);
    });
  }

  get(sql, params = [], callback) {
    if (typeof params === 'function') {
      callback = params;
      params = [];
    }
    this.client.execute({ sql, args: params }).then(result => {
      const row = result.rows.length > 0 ? result.rows[0] : null;
      if (callback) callback(null, row);
    }).catch(err => {
      if (callback) callback(err);
    });
  }

  all(sql, params = [], callback) {
    if (typeof params === 'function') {
      callback = params;
      params = [];
    }
    this.client.execute({ sql, args: params }).then(result => {
      if (callback) callback(null, result.rows);
    }).catch(err => {
      if (callback) callback(err);
    });
  }

  prepare(sql) {
    const self = this;
    return {
      run: function(...args) {
        let callback;
        if (args.length > 0 && typeof args[args.length - 1] === 'function') {
          callback = args.pop();
        }
        self.run(sql, args, callback);
      },
      finalize: function() {}
    };
  }
}

const db = new LibSqlWrapper();
console.log('Connected to Turso Cloud Database.');
setTimeout(() => { initializeDatabase(); }, 500);

// Database Initialization
function initializeDatabase() {
  db.serialize(() => {
    // Enable Foreign Keys
    db.run('PRAGMA foreign_keys = ON;');

    // Check if we need to migrate from v1 (single-user) schema
    db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='users'", (err, row) => {
      if (err) {
        console.error('Error checking schema:', err);
        return;
      }
      
      if (!row) {
        console.log('Detected legacy v1 single-user database. Starting automatic migration to multi-user v2 schema...');
        migrateLegacyDatabase();
      } else {
        createV2Tables();
      }
    });
  });
}

function createV2Tables(callback) {
  db.serialize(() => {
    // 1. Users Table
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);

    // 2. Calendars Table (unique name scoped per user)
    db.run(`
      CREATE TABLE IF NOT EXISTS calendars (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        description TEXT,
        UNIQUE(user_id, name),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 3. Tasks Table
    db.run(`
      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        calendar_id INTEGER NOT NULL,
        due_date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        reminder_time TEXT,
        completed_at TEXT,
        is_focus INTEGER DEFAULT 0,
        FOREIGN KEY (calendar_id) REFERENCES calendars(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 4. Habits Table (unique name scoped per user)
    db.run(`
      CREATE TABLE IF NOT EXISTS habits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        frequency TEXT NOT NULL DEFAULT 'daily',
        created_at TEXT NOT NULL,
        UNIQUE(user_id, name),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 5. Habit Logs Table
    db.run(`
      CREATE TABLE IF NOT EXISTS habit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        habit_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        UNIQUE(habit_id, date),
        FOREIGN KEY (habit_id) REFERENCES habits(id) ON DELETE CASCADE
      )
    `);

    // 6. Long-Term Goals Table
    db.run(`
      CREATE TABLE IF NOT EXISTS goals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        timeframe TEXT NOT NULL,
        progress INTEGER DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        color TEXT NOT NULL,
        target_date TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 7. Milestones Table
    db.run(`
      CREATE TABLE IF NOT EXISTS milestones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        goal_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE
      )
    `);

    // 8. Journal Table (unique date scoped per user)
    db.run(`
      CREATE TABLE IF NOT EXISTS journal (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        content TEXT NOT NULL,
        UNIQUE(user_id, date),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // 9. Settings Table (composite primary key scoped per user)
    db.run(`
      CREATE TABLE IF NOT EXISTS settings (
        user_id INTEGER NOT NULL,
        key TEXT NOT NULL,
        value TEXT,
        PRIMARY KEY (user_id, key),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `, () => {
      if (callback) callback();
    });
  });
}

function migrateLegacyDatabase() {
  console.log('Migrating legacy data...');
  
  // Read all legacy tables
  const data = {};
  const tables = ['calendars', 'tasks', 'habits', 'habit_logs', 'goals', 'milestones', 'journal', 'settings'];
  let tablesRead = 0;
  
  const readTable = (tableName) => {
    db.all(`SELECT * FROM ${tableName}`, [], (err, rows) => {
      data[tableName] = err ? [] : rows;
      tablesRead++;
      
      if (tablesRead === tables.length) {
        dropAndRebuild(data);
      }
    });
  };
  
  tables.forEach(t => {
    db.get(`SELECT name FROM sqlite_master WHERE type='table' AND name='${t}'`, (err, row) => {
      if (row) {
        readTable(t);
      } else {
        data[t] = [];
        tablesRead++;
        if (tablesRead === tables.length) {
          dropAndRebuild(data);
        }
      }
    });
  });
}

function dropAndRebuild(data) {
  db.serialize(() => {
    // Disable foreign key checks for dropping and rebuilding
    db.run('PRAGMA foreign_keys = OFF;');
    
    const tablesToDrop = ['calendars', 'tasks', 'habits', 'habit_logs', 'goals', 'milestones', 'journal', 'settings'];
    tablesToDrop.forEach(t => {
      db.run(`DROP TABLE IF EXISTS ${t}`);
    });
    
    // Re-create all tables in V2 format (retaining OFF state for seeding)
    createV2Tables(() => {
      console.log('V2 tables created. Seeding migrated items...');
      
      // 1. Create a default user so migrated items have a valid owner
      const defaultPasswordHash = bcrypt.hashSync('admin123', 10);
      const nowStr = new Date().toISOString();
      
      db.run(
        `INSERT INTO users (id, username, email, password_hash, created_at) VALUES (1, ?, ?, ?, ?)`,
        ['admin', 'admin@local.com', defaultPasswordHash, nowStr],
        function(err) {
          if (err) {
            console.error('Error creating default user:', err);
            return;
          }
          console.log('Created default user (username: admin, password: admin123)');
          
          // Seed calendars
          if (data.calendars && data.calendars.length > 0) {
            const stmt = db.prepare('INSERT INTO calendars (id, user_id, name, color, description) VALUES (?, 1, ?, ?, ?)');
            data.calendars.forEach(c => stmt.run(c.id, c.name, c.color, c.description));
            stmt.finalize();
          }
          
          // Seed tasks
          if (data.tasks && data.tasks.length > 0) {
            const stmt = db.prepare('INSERT INTO tasks (id, user_id, title, description, calendar_id, due_date, status, reminder_time, completed_at, is_focus) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)');
            data.tasks.forEach(t => stmt.run(t.id, t.title, t.description, t.calendar_id, t.due_date, t.status, t.reminder_time, t.completed_at, t.is_focus));
            stmt.finalize();
          }
          
          // Seed habits
          if (data.habits && data.habits.length > 0) {
            const stmt = db.prepare('INSERT INTO habits (id, user_id, name, color, frequency, created_at) VALUES (?, 1, ?, ?, ?, ?)');
            data.habits.forEach(h => stmt.run(h.id, h.name, h.color, h.frequency, h.created_at));
            stmt.finalize();
          }
          
          // Seed habit_logs
          if (data.habit_logs && data.habit_logs.length > 0) {
            const stmt = db.prepare('INSERT INTO habit_logs (id, habit_id, date) VALUES (?, ?, ?)');
            data.habit_logs.forEach(l => stmt.run(l.id, l.habit_id, l.date));
            stmt.finalize();
          }
          
          // Seed goals
          if (data.goals && data.goals.length > 0) {
            const stmt = db.prepare('INSERT INTO goals (id, user_id, title, description, timeframe, progress, status, color, target_date) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)');
            data.goals.forEach(g => stmt.run(g.id, g.title, g.description, g.timeframe, g.progress, g.status, g.color, g.target_date));
            stmt.finalize();
          }
          
          // Seed milestones
          if (data.milestones && data.milestones.length > 0) {
            const stmt = db.prepare('INSERT INTO milestones (id, goal_id, title, status) VALUES (?, ?, ?, ?)');
            data.milestones.forEach(m => stmt.run(m.id, m.goal_id, m.title, m.status));
            stmt.finalize();
          }
          
          // Seed journal
          if (data.journal && data.journal.length > 0) {
            const stmt = db.prepare('INSERT INTO journal (id, user_id, date, content) VALUES (?, 1, ?, ?)');
            data.journal.forEach(j => stmt.run(j.id, j.date, j.content));
            stmt.finalize();
          }
          
          // Seed settings
          if (data.settings && data.settings.length > 0) {
            const stmt = db.prepare('INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (1, ?, ?)');
            data.settings.forEach(s => stmt.run(s.key, s.value));
            stmt.finalize();
          } else {
            db.run("INSERT OR IGNORE INTO settings (user_id, key, value) VALUES (1, 'custom_column_header', 'Within 2 Weeks')");
          }
          
          // Enable foreign keys back after complete database rebuild and restore
          db.run('PRAGMA foreign_keys = ON;');
          console.log('Database migration successfully completed!');
        }
      );
    });
  });
}

// --- User Authentication Middleware ---
const authenticateJWT = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (authHeader) {
    const token = authHeader.split(' ')[1]; // "Bearer <token>"
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (err) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      req.userId = user.id;
      req.username = user.username;
      next();
    });
  } else {
    res.status(401).json({ error: 'Unauthorized' });
  }
};

// --- User Authentication Endpoints ---

app.post('/api/auth/register', (req, res) => {
  const { username, email, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  // Hash password
  const passwordHash = bcrypt.hashSync(password, 10);
  const nowStr = new Date().toISOString();

  db.run(
    'INSERT INTO users (username, email, password_hash, created_at) VALUES (?, ?, ?, ?)',
    [username, email || '', passwordHash, nowStr],
    function (err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ error: 'Username already exists.' });
        }
        return res.status(500).json({ error: err.message });
      }
      
      const userId = this.lastID;
      
      // Auto-seed default calendars for the new user
      const defaultCalendars = [
        { name: 'Work', color: '#3b82f6', description: 'Office tasks, meetings, development' },
        { name: 'Personal', color: '#a855f7', description: 'Chores, social activities, home tasks' },
        { name: 'Fitness', color: '#10b981', description: 'Workouts, sports, meals, health tracking' },
        { name: 'Learning', color: '#f59e0b', description: 'Reading, courses, skill acquisition' }
      ];
      const stmtCal = db.prepare('INSERT INTO calendars (user_id, name, color, description) VALUES (?, ?, ?, ?)');
      defaultCalendars.forEach(cal => {
        stmtCal.run(userId, cal.name, cal.color, cal.description);
      });
      stmtCal.finalize();

      // Auto-seed default habits for the new user
      const defaultHabits = [
        { name: 'Hydration (Drink Water)', color: '#0ea5e9', frequency: 'daily' },
        { name: 'Exercise (30 mins)', color: '#10b981', frequency: 'daily' },
        { name: 'Read 10 Pages', color: '#f59e0b', frequency: 'daily' },
        { name: 'DSA', color: '#8b5cf6', frequency: 'daily' }
      ];
      const stmtHabit = db.prepare('INSERT INTO habits (user_id, name, color, frequency, created_at) VALUES (?, ?, ?, ?, ?)');
      defaultHabits.forEach(h => {
        stmtHabit.run(userId, h.name, h.color, h.frequency, nowStr);
      });
      stmtHabit.finalize();

      // Auto-seed default settings
      db.run("INSERT INTO settings (user_id, key, value) VALUES (?, 'custom_column_header', 'Within 2 Weeks')", [userId]);

      // Generate token
      const token = jwt.sign({ id: userId, username }, JWT_SECRET, { expiresIn: '30d' });
      res.status(201).json({ token, username });
    }
  );
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  db.get('SELECT * FROM users WHERE username = ?', [username], (err, user) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!user) return res.status(400).json({ error: 'Invalid username or password.' });

    // Verify password
    const isPasswordCorrect = bcrypt.compareSync(password, user.password_hash);
    if (!isPasswordCorrect) {
      return res.status(400).json({ error: 'Invalid username or password.' });
    }

    // Generate token
    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '30d' });
    res.json({ token, username: user.username });
  });
});

// --- API Endpoints: Calendars ---

app.get('/api/calendars', authenticateJWT, (req, res) => {
  db.all('SELECT * FROM calendars WHERE user_id = ?', [req.userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/calendars', authenticateJWT, (req, res) => {
  const { name, color, description } = req.body;
  if (!name || !color) return res.status(400).json({ error: 'Name and color are required.' });

  db.run(
    'INSERT INTO calendars (user_id, name, color, description) VALUES (?, ?, ?, ?)',
    [req.userId, name, color, description || ''],
    function (err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ error: 'Calendar group already exists.' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.status(201).json({ id: this.lastID, name, color, description });
    }
  );
});

app.delete('/api/calendars/:id', authenticateJWT, (req, res) => {
  db.run('DELETE FROM calendars WHERE id = ? AND user_id = ?', [req.params.id, req.userId], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Calendar deleted successfully', changes: this.changes });
  });
});

// --- API Endpoints: Tasks ---

app.get('/api/tasks', authenticateJWT, (req, res) => {
  const { start_date, end_date, calendar_id } = req.query;
  let query = `
    SELECT t.*, c.name as calendar_name, c.color as calendar_color 
    FROM tasks t
    JOIN calendars c ON t.calendar_id = c.id
    WHERE t.user_id = ?
  `;
  const params = [req.userId];

  if (start_date && end_date) {
    query += ' AND t.due_date >= ? AND t.due_date <= ?';
    params.push(start_date, end_date);
  } else if (start_date) {
    query += ' AND t.due_date = ?';
    params.push(start_date);
  }

  if (calendar_id) {
    query += ' AND t.calendar_id = ?';
    params.push(calendar_id);
  }

  query += ' ORDER BY t.due_date ASC, t.id ASC';

  db.all(query, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/tasks', authenticateJWT, (req, res) => {
  const { title, description, calendar_id, due_date, status, reminder_time, is_focus } = req.body;
  if (!title || !calendar_id || !due_date) {
    return res.status(400).json({ error: 'Title, calendar_id, and due_date are required.' });
  }

  const taskStatus = status || 'pending';
  const completedAt = taskStatus === 'completed' ? new Date().toISOString() : null;
  const taskFocus = is_focus ? 1 : 0;

  const saveTask = () => {
    db.run(
      `INSERT INTO tasks (user_id, title, description, calendar_id, due_date, status, reminder_time, completed_at, is_focus)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.userId, title, description || '', calendar_id, due_date, taskStatus, reminder_time || null, completedAt, taskFocus],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({
          id: this.lastID,
          title,
          description,
          calendar_id,
          due_date,
          status: taskStatus,
          reminder_time,
          completed_at: completedAt,
          is_focus: taskFocus
        });
      }
    );
  };

  if (taskFocus === 1) {
    db.run('UPDATE tasks SET is_focus = 0 WHERE due_date = ? AND user_id = ?', [due_date, req.userId], (err) => {
      if (err) console.error('Failed to reset previous focus tasks:', err.message);
      saveTask();
    });
  } else {
    saveTask();
  }
});

app.put('/api/tasks/:id', authenticateJWT, (req, res) => {
  const { id } = req.params;
  const { title, description, calendar_id, due_date, status, reminder_time, is_focus } = req.body;

  db.get('SELECT * FROM tasks WHERE id = ? AND user_id = ?', [id, req.userId], (err, task) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const updatedTitle = title !== undefined ? title : task.title;
    const updatedDesc = description !== undefined ? description : task.description;
    const updatedCalId = calendar_id !== undefined ? calendar_id : task.calendar_id;
    const updatedDueDate = due_date !== undefined ? due_date : task.due_date;
    const updatedStatus = status !== undefined ? status : task.status;
    const updatedReminder = reminder_time !== undefined ? reminder_time : task.reminder_time;
    const updatedFocus = is_focus !== undefined ? (is_focus ? 1 : 0) : task.is_focus;

    let updatedCompletedAt = task.completed_at;
    if (status !== undefined) {
      if (status === 'completed' && task.status !== 'completed') {
        updatedCompletedAt = new Date().toISOString();
      } else if (status !== 'completed') {
        updatedCompletedAt = null;
      }
    }

    const updateTask = () => {
      db.run(
        `UPDATE tasks 
         SET title = ?, description = ?, calendar_id = ?, due_date = ?, status = ?, reminder_time = ?, completed_at = ?, is_focus = ?
         WHERE id = ? AND user_id = ?`,
        [updatedTitle, updatedDesc, updatedCalId, updatedDueDate, updatedStatus, updatedReminder, updatedCompletedAt, updatedFocus, id, req.userId],
        function (err) {
          if (err) return res.status(500).json({ error: err.message });
          res.json({
            id: parseInt(id),
            title: updatedTitle,
            description: updatedDesc,
            calendar_id: updatedCalId,
            due_date: updatedDueDate,
            status: updatedStatus,
            reminder_time: updatedReminder,
            completed_at: updatedCompletedAt,
            is_focus: updatedFocus,
            changes: this.changes
          });
        }
      );
    };

    if (updatedFocus === 1) {
      db.run('UPDATE tasks SET is_focus = 0 WHERE due_date = ? AND id != ? AND user_id = ?', [updatedDueDate, id, req.userId], (err) => {
        if (err) console.error('Failed to reset previous focus tasks:', err.message);
        updateTask();
      });
    } else {
      updateTask();
    }
  });
});

app.delete('/api/tasks/:id', authenticateJWT, (req, res) => {
  db.run('DELETE FROM tasks WHERE id = ? AND user_id = ?', [req.params.id, req.userId], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Task deleted successfully', changes: this.changes });
  });
});

// --- API Endpoints: Habits ---

app.get('/api/habits', authenticateJWT, (req, res) => {
  db.all('SELECT * FROM habits WHERE user_id = ? ORDER BY id ASC', [req.userId], (err, habits) => {
    if (err) return res.status(500).json({ error: err.message });
    
    db.all(
      `SELECT hl.* FROM habit_logs hl 
       JOIN habits h ON hl.habit_id = h.id 
       WHERE h.user_id = ?`,
      [req.userId],
      (err, logs) => {
        if (err) return res.status(500).json({ error: err.message });
        
        const response = habits.map(h => ({
          ...h,
          logs: logs.filter(l => l.habit_id === h.id).map(l => l.date)
        }));
        res.json(response);
      }
    );
  });
});

app.post('/api/habits', authenticateJWT, (req, res) => {
  const { name, color, frequency } = req.body;
  if (!name || !color) return res.status(400).json({ error: 'Name and color are required.' });

  const createdAt = new Date().toISOString();
  db.run(
    'INSERT INTO habits (user_id, name, color, frequency, created_at) VALUES (?, ?, ?, ?, ?)',
    [req.userId, name, color, frequency || 'daily', createdAt],
    function (err) {
      if (err) {
        if (err.message.includes('UNIQUE')) {
          return res.status(400).json({ error: 'Habit group already exists.' });
        }
        return res.status(500).json({ error: err.message });
      }
      res.status(201).json({ id: this.lastID, name, color, frequency, created_at: createdAt, logs: [] });
    }
  );
});

app.delete('/api/habits/:id', authenticateJWT, (req, res) => {
  db.run('DELETE FROM habits WHERE id = ? AND user_id = ?', [req.params.id, req.userId], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Habit deleted successfully', changes: this.changes });
  });
});

app.post('/api/habits/:id/toggle', authenticateJWT, (req, res) => {
  const { id } = req.params;
  const { date } = req.body;
  if (!date) return res.status(400).json({ error: 'Date is required.' });

  db.get('SELECT id FROM habits WHERE id = ? AND user_id = ?', [id, req.userId], (err, habit) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!habit) return res.status(404).json({ error: 'Habit not found.' });

    db.get('SELECT id FROM habit_logs WHERE habit_id = ? AND date = ?', [id, date], (err, row) => {
      if (err) return res.status(500).json({ error: err.message });

      if (row) {
        db.run('DELETE FROM habit_logs WHERE id = ?', [row.id], function (err) {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ status: 'removed', habit_id: parseInt(id), date });
        });
      } else {
        db.run('INSERT INTO habit_logs (habit_id, date) VALUES (?, ?)', [id, date], function (err) {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ status: 'added', habit_id: parseInt(id), date });
        });
      }
    });
  });
});

// --- API Endpoints: Long-Term Goals ---

app.get('/api/goals', authenticateJWT, (req, res) => {
  db.all('SELECT * FROM goals WHERE user_id = ? ORDER BY id ASC', [req.userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/goals', authenticateJWT, (req, res) => {
  const { title, description, timeframe, progress, status, color, target_date } = req.body;
  if (!title || !timeframe || !color) {
    return res.status(400).json({ error: 'Title, timeframe, and color are required.' });
  }

  db.run(
    `INSERT INTO goals (user_id, title, description, timeframe, progress, status, color, target_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.userId, title, description || '', timeframe, progress || 0, status || 'active', color, target_date || null],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.status(201).json({
        id: this.lastID,
        title,
        description,
        timeframe,
        progress: progress || 0,
        status: status || 'active',
        color,
        target_date
      });
    }
  );
});

app.put('/api/goals/:id', authenticateJWT, (req, res) => {
  const { id } = req.params;
  const { title, description, timeframe, progress, status, color, target_date } = req.body;

  db.get('SELECT * FROM goals WHERE id = ? AND user_id = ?', [id, req.userId], (err, goal) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!goal) return res.status(404).json({ error: 'Goal not found.' });

    const uTitle = title !== undefined ? title : goal.title;
    const uDesc = description !== undefined ? description : goal.description;
    const uTimeframe = timeframe !== undefined ? timeframe : goal.timeframe;
    const uProgress = progress !== undefined ? progress : goal.progress;
    const uStatus = status !== undefined ? status : goal.status;
    const uColor = color !== undefined ? color : goal.color;
    const uTargetDate = target_date !== undefined ? target_date : goal.target_date;

    db.run(
      `UPDATE goals 
       SET title = ?, description = ?, timeframe = ?, progress = ?, status = ?, color = ?, target_date = ?
       WHERE id = ? AND user_id = ?`,
      [uTitle, uDesc, uTimeframe, uProgress, uStatus, uColor, uTargetDate, id, req.userId],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({
          id: parseInt(id),
          title: uTitle,
          description: uDesc,
          timeframe: uTimeframe,
          progress: uProgress,
          status: uStatus,
          color: uColor,
          target_date: uTargetDate,
          changes: this.changes
        });
      }
    );
  });
});

app.delete('/api/goals/:id', authenticateJWT, (req, res) => {
  db.run('DELETE FROM goals WHERE id = ? AND user_id = ?', [req.params.id, req.userId], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Goal deleted successfully', changes: this.changes });
  });
});

// --- API Endpoints: Daily Journal ---

app.get('/api/journal/:date', authenticateJWT, (req, res) => {
  const { date } = req.params;
  db.get('SELECT content FROM journal WHERE date = ? AND user_id = ?', [date, req.userId], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ content: row ? row.content : '' });
  });
});

app.get('/api/journal', authenticateJWT, (req, res) => {
  db.all('SELECT * FROM journal WHERE user_id = ? ORDER BY date DESC', [req.userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/journal', authenticateJWT, (req, res) => {
  const { date, content } = req.body;
  if (!date || content === undefined) {
    return res.status(400).json({ error: 'Date and content are required.' });
  }

  db.run(
    'INSERT OR REPLACE INTO journal (user_id, date, content) VALUES (?, ?, ?)',
    [req.userId, date, content],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ message: 'Journal saved successfully', date, content });
    }
  );
});

// --- API Endpoints: Stats ---

app.get('/api/stats', authenticateJWT, (req, res) => {
  const statsQuery = `
    SELECT 
      c.id as calendar_id,
      c.name as calendar_name,
      c.color as calendar_color,
      SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) as completed_count,
      SUM(CASE WHEN t.status = 'in-progress' THEN 1 ELSE 0 END) as in_progress_count,
      SUM(CASE WHEN t.status = 'pending' THEN 1 ELSE 0 END) as pending_count,
      COUNT(t.id) as total_count
    FROM calendars c
    LEFT JOIN tasks t ON c.id = t.calendar_id AND t.user_id = ?
    WHERE c.user_id = ?
    GROUP BY c.id
  `;
  db.all(statsQuery, [req.userId, req.userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// --- API Endpoints: Goal Milestones ---

app.get('/api/goals/:goalId/milestones', authenticateJWT, (req, res) => {
  const { goalId } = req.params;
  
  db.get('SELECT id FROM goals WHERE id = ? AND user_id = ?', [goalId, req.userId], (err, goal) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!goal) return res.status(404).json({ error: 'Goal not found.' });

    db.all('SELECT * FROM milestones WHERE goal_id = ? ORDER BY id ASC', [goalId], (err, rows) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json(rows);
    });
  });
});

app.post('/api/goals/:goalId/milestones', authenticateJWT, (req, res) => {
  const { goalId } = req.params;
  const { title } = req.body;
  if (!title) return res.status(400).json({ error: 'Title is required.' });

  db.get('SELECT id FROM goals WHERE id = ? AND user_id = ?', [goalId, req.userId], (err, goal) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!goal) return res.status(404).json({ error: 'Goal not found.' });

    db.run(
      'INSERT INTO milestones (goal_id, title, status) VALUES (?, ?, ?)',
      [goalId, title, 'pending'],
      function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({ id: this.lastID, goal_id: parseInt(goalId), title, status: 'pending' });
      }
    );
  });
});

app.put('/api/milestones/:id', authenticateJWT, (req, res) => {
  const { id } = req.params;
  const { title, status } = req.body;

  db.get(
    'SELECT m.* FROM milestones m JOIN goals g ON m.goal_id = g.id WHERE m.id = ? AND g.user_id = ?',
    [id, req.userId],
    (err, milestone) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!milestone) return res.status(404).json({ error: 'Milestone not found.' });

      const uTitle = title !== undefined ? title : milestone.title;
      const uStatus = status !== undefined ? status : milestone.status;

      db.run(
        'UPDATE milestones SET title = ?, status = ? WHERE id = ?',
        [uTitle, uStatus, id],
        function (err) {
          if (err) return res.status(500).json({ error: err.message });
          res.json({ id: parseInt(id), goal_id: milestone.goal_id, title: uTitle, status: uStatus });
        }
      );
    }
  );
});

app.delete('/api/milestones/:id', authenticateJWT, (req, res) => {
  const { id } = req.params;

  db.get(
    'SELECT m.* FROM milestones m JOIN goals g ON m.goal_id = g.id WHERE m.id = ? AND g.user_id = ?',
    [id, req.userId],
    (err, milestone) => {
      if (err) return res.status(500).json({ error: err.message });
      if (!milestone) return res.status(404).json({ error: 'Milestone not found.' });

      db.run('DELETE FROM milestones WHERE id = ?', [id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Milestone deleted successfully', id: parseInt(id) });
      });
    }
  );
});

// --- API Endpoints: Settings ---

app.get('/api/settings', authenticateJWT, (req, res) => {
  db.all('SELECT * FROM settings WHERE user_id = ?', [req.userId], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    const settings = {};
    rows.forEach(r => { settings[r.key] = r.value; });
    
    if (!settings.custom_column_header) {
      settings.custom_column_header = 'Within 2 Weeks';
    }
    res.json(settings);
  });
});

app.post('/api/settings', authenticateJWT, (req, res) => {
  const { key, value } = req.body;
  if (!key || value === undefined) {
    return res.status(400).json({ error: 'Key and value are required.' });
  }
  db.run('INSERT OR REPLACE INTO settings (user_id, key, value) VALUES (?, ?, ?)', [req.userId, key, value], function (err) {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ message: 'Setting saved successfully', key, value });
  });
});

// Handle SPA routing
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start Server (Only if running locally, otherwise Vercel handles it)
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

// Export the Express app for Vercel Serverless
module.exports = app;
