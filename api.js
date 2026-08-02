const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

// ====== CẤU HÌNH ======
const CONFIG = {
    ADMIN_KEY: process.env.ADMIN_KEY || 'hoang_admin_key_123',
    DATABASE_URL: process.env.DATABASE_URL || 'postgresql://premium_hoang_user:4v1V5TJ5G15PHfX7NsV4WpFfieJULTdd@dpg-d9nsi5bm8hqs73f190ng-a.ohio-postgres.render.com/premium_hoang'
};

// ====== MIDDLEWARE ======
app.use(cors());
app.use(express.json());

// ====== KẾT NỐI DATABASE ======
const pool = new Pool({
    connectionString: CONFIG.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

// ====== TẠO BẢNG ======
async function initDatabase() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS redeem_keys (
            id SERIAL PRIMARY KEY,
            short_key TEXT UNIQUE,
            used BOOLEAN DEFAULT FALSE,
            used_by TEXT,
            key_type TEXT DEFAULT 'script',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS premium_keys (
            id SERIAL PRIMARY KEY,
            long_key TEXT UNIQUE,
            discord_id TEXT UNIQUE,
            hwid_client TEXT,
            hwid_machine TEXT,
            reset_key TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS users (
            discord_id TEXT PRIMARY KEY,
            username TEXT,
            premium BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);
    console.log('✅ Database ready');
}
initDatabase();

// ====== ENDPOINTS ======

// 1️⃣ Xác thực key/HWID
app.get('/verify', async (req, res) => {
    const { discord_id, hwid_client, hwid_machine, key } = req.query;

    // Nếu có key → kiểm tra key dài
    if (key && discord_id) {
        const result = await pool.query('SELECT * FROM premium_keys WHERE discord_id = $1 AND long_key = $2', [discord_id, key]);
        if (result.rows.length === 0) {
            return res.json({ success: false, message: 'Key không hợp lệ hoặc không thuộc về bạn!' });
        }

        const user = result.rows[0];

        // Lưu HWID nếu chưa có
        if (!user.hwid_client && hwid_client) {
            await pool.query('UPDATE premium_keys SET hwid_client = $1 WHERE discord_id = $2', [hwid_client, discord_id]);
        }
        if (!user.hwid_machine && hwid_machine) {
            await pool.query('UPDATE premium_keys SET hwid_machine = $1 WHERE discord_id = $2', [hwid_machine, discord_id]);
        }

        return res.json({ success: true, message: 'Xác thực thành công!' });
    }

    // Kiểm tra HWID (nếu đã có premium)
    if (discord_id && hwid_client && hwid_machine) {
        const result = await pool.query('SELECT * FROM premium_keys WHERE discord_id = $1', [discord_id]);
        if (result.rows.length === 0) {
            return res.json({ success: false, message: 'Chưa có premium! Vui lòng nhập key.' });
        }

        const user = result.rows[0];

        let clientValid = false;
        if (!user.hwid_client) {
            await pool.query('UPDATE premium_keys SET hwid_client = $1 WHERE discord_id = $2', [hwid_client, discord_id]);
            clientValid = true;
        } else {
            clientValid = (user.hwid_client === hwid_client);
        }

        let machineValid = false;
        if (!user.hwid_machine) {
            await pool.query('UPDATE premium_keys SET hwid_machine = $1 WHERE discord_id = $2', [hwid_machine, discord_id]);
            machineValid = true;
        } else {
            machineValid = (user.hwid_machine === hwid_machine);
        }

        if (clientValid && machineValid) {
            return res.json({ success: true, premium: true, message: 'Xác thực thành công!' });
        } else {
            return res.json({ success: false, hwid_mismatch: true, message: 'HWID không khớp!' });
        }
    }

    res.json({ success: false, message: 'Thiếu thông tin!' });
});

// 2️⃣ Reset HWID
app.post('/reset-hwid', async (req, res) => {
    const { discord_id, reset_key, type } = req.body;

    if (!discord_id || !reset_key || !type) {
        return res.json({ success: false, message: 'Thiếu thông tin!' });
    }

    const result = await pool.query('SELECT * FROM redeem_keys WHERE short_key = $1 AND used = FALSE AND key_type = "reset"', [reset_key]);
    if (result.rows.length > 0) {
        await pool.query('UPDATE redeem_keys SET used = TRUE, used_by = $1 WHERE short_key = $2', [discord_id, reset_key]);
        if (type === 'machine') {
            await pool.query('UPDATE premium_keys SET hwid_machine = NULL WHERE discord_id = $1', [discord_id]);
        } else if (type === 'client') {
            await pool.query('UPDATE premium_keys SET hwid_client = NULL WHERE discord_id = $1', [discord_id]);
        }
        return res.json({ success: true, message: `Đã reset HWID ${type} thành công!` });
    }

    const userResult = await pool.query('SELECT reset_key FROM premium_keys WHERE discord_id = $1', [discord_id]);
    if (userResult.rows.length > 0 && userResult.rows[0].reset_key === reset_key) {
        const newResetKey = crypto.randomBytes(8).toString('hex');
        if (type === 'machine') {
            await pool.query('UPDATE premium_keys SET hwid_machine = NULL, reset_key = $1 WHERE discord_id = $2', [newResetKey, discord_id]);
        } else if (type === 'client') {
            await pool.query('UPDATE premium_keys SET hwid_client = NULL, reset_key = $1 WHERE discord_id = $2', [newResetKey, discord_id]);
        }
        return res.json({
            success: true,
            message: `Đã reset HWID ${type} thành công!`,
            new_reset_key: newResetKey
        });
    }

    res.json({ success: false, message: 'Key reset không hợp lệ!' });
});

// 3️⃣ Lấy thông tin user
app.get('/user-info', async (req, res) => {
    const { discord_id } = req.query;
    if (!discord_id) {
        return res.json({ success: false, message: 'Thiếu discord_id!' });
    }

    const result = await pool.query('SELECT * FROM users WHERE discord_id = $1', [discord_id]);
    if (result.rows.length === 0) {
        return res.json({ success: false, message: 'User không tồn tại!' });
    }

    res.json({ success: true, user: result.rows[0] });
});

// 4️⃣ Trả về main script (đã obfuscate)
app.get('/get-main', async (req, res) => {
    const { discord_id, hwid_client, hwid_machine } = req.query;

    if (!discord_id || !hwid_client || !hwid_machine) {
        return res.status(400).send('Thiếu thông tin!');
    }

    const result = await pool.query('SELECT * FROM premium_keys WHERE discord_id = $1', [discord_id]);
    if (result.rows.length === 0) {
        return res.status(403).send('Chưa có premium!');
    }

    const user = result.rows[0];
    if (user.hwid_client !== hwid_client || user.hwid_machine !== hwid_machine) {
        return res.status(403).send('HWID không khớp!');
    }

    res.sendFile(path.join(__dirname, 'main_obfuscated.lua'));
});

// 5️⃣ Health check
app.get('/health', (req, res) => {
    res.json({ status: 'online', uptime: process.uptime(), timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
    console.log(`✅ API server đang chạy tại port ${PORT}`);
});
