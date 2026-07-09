# Chronos Flow 🌌

A premium, highly interactive full-stack personal planner and columnar calendar workspace. Designed to help you organize daily tasks across different work groups, track completion progress, and receive customized visual and audio notifications.

![Main Interface Layout](https://img.shields.io/badge/Aesthetics-Glassmorphism-blueviolet?style=for-the-badge)
![Tech Stack](https://img.shields.io/badge/Stack-Node.js%20%7C%20Express%20%7C%20SQLite-blue?style=for-the-badge)

---

## Key Features

1. **Spreadsheet Agenda Grid**: View dates in the left column and customized calendar group columns (Work, Personal, Fitness, etc.) in the rest.
2. **Interactive Management**: Create, edit, schedule, and delete tasks directly from any intersecting date/group grid cell.
3. **Advanced Reminders**: Pulse browser tabs, play custom sound effects, and display floating visual banners when tasks are due.
4. **Offline sound synthesizer**: Integrated HTML5 AudioContext sound engine (zero external audio files needed).
5. **Progress Analytics**: Circular SVG progress gauge showing completion rate metrics in real-time.
6. **Backend Persistence**: Express.js server connected to a fast, reliable SQLite database.

---

## 🚀 Running Locally

Chronos Flow is extremely easy to set up on your local machine:

1. **Install Dependencies** (already done in this workspace):
   ```bash
   npm install
   ```

2. **Start the Local Server**:
   ```bash
   npm start
   ```

3. **Access the Web App**:
   Open your browser and navigate to:
   ```text
   http://localhost:3000
   ```

4. **Stop the Server**:
   Press `Ctrl + C` in your terminal.

---

## ☁️ Fully Backend Deployed (Render.com Guide)

Render is a fantastic, free-tier hosting platform that supports full-stack Node.js servers and provides **Persistent Disks** (crucial for SQLite database storage so that your data is saved permanently across redeployments).

### Step 1: Push Code to GitHub
1. Create a new, private repository on GitHub (e.g., `chronos-flow`).
2. Initialize git and push this project directory's contents to your repository:
   ```bash
   git init
   git add .
   git commit -m "Initial commit of Chronos Flow Planner"
   git remote add origin <your-github-repo-url>
   git branch -M main
   git push -u origin main
   ```

### Step 2: Create a Web Service on Render
1. Go to [Render.com](https://render.com) and sign up for a free account.
2. Click **New +** at the top right and select **Web Service**.
3. Link your GitHub account and select your `chronos-flow` repository.
4. Set the following configuration values:
   - **Name**: `chronos-flow`
   - **Region**: Choose the region closest to you.
   - **Branch**: `main`
   - **Runtime**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: `Free`

### Step 3: Mount a Persistent Disk
*Since Render free instances sleep/restart and reset their local filesystem, we must mount a persistent disk to host the SQLite database.*

1. Scroll down to the **Advanced** settings on the Web Service creation page (or go to the **Settings** tab after creation).
2. Click **Add Disk** or locate **Disks** in the sidebar.
3. Enter the following parameters:
   - **Name**: `planner-db-storage`
   - **Mount Path**: `/data`
   - **Size**: `1 GiB` (SQLite files are very small; 1 GB can hold millions of tasks).

### Step 4: Configure Environment Variables
1. Navigate to the **Environment** tab of your Render Web Service.
2. Click **Add Environment Variable** and enter:
   - **Key**: `DATABASE_PATH`
   - **Value**: `/data/planner.db`
3. Click **Save Changes**.

Render will automatically deploy your application. Once finished, you will receive a public URL (e.g., `https://chronos-flow.onrender.com`) that you can open on your computer or mobile phone to manage your personal planner from anywhere!

---

## Database Schema (SQLite)

Chronos Flow automatically seeds the SQLite database with standard tables and calendars on startup:

### `calendars`
- `id` (INTEGER PRIMARY KEY)
- `name` (TEXT UNIQUE)
- `color` (TEXT HEX)
- `description` (TEXT)

### `tasks`
- `id` (INTEGER PRIMARY KEY)
- `title` (TEXT)
- `description` (TEXT)
- `calendar_id` (INTEGER REFERENCES calendars)
- `due_date` (TEXT - YYYY-MM-DD)
- `status` (TEXT - pending, in-progress, completed)
- `reminder_time` (TEXT - HH:MM)
- `completed_at` (TEXT datetime)
