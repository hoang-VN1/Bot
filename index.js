const { Client, GatewayIntentBits, SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { Pool } = require('pg');
const crypto = require('crypto');

// ====== CẤU HÌNH (THAY THÔNG TIN CỦA BẠN) ======
const CONFIG = {
    DISCORD_TOKEN: 'YOUR_BOT_TOKEN_HERE',          // Token bot từ Discord Developer Portal
    GUILD_ID: 'YOUR_SERVER_ID_HERE',               // ID server Discord
    PREMIUM_ROLE_ID: 'YOUR_ROLE_ID_HERE',          // ID role Premium
    ADMIN_ROLE_ID: 'YOUR_ADMIN_ROLE_ID_HERE',      // ID role Admin
    DATABASE_URL: 'postgresql://...'               // URL PostgreSQL từ Render
};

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

// ====== DISCORD BOT ======
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
    ]
});

client.once('ready', async () => {
    console.log(`✅ Bot đã sẵn sàng! Logged as ${client.user.tag}`);

    const commands = [
        // /addkey - Admin tạo key
        new SlashCommandBuilder()
            .setName('addkey')
            .setDescription('Tạo key để bán (Admin only)')
            .addStringOption(option =>
                option.setName('type')
                    .setDescription('Loại key')
                    .setRequired(true)
                    .addChoices(
                        { name: '🔑 Key Script (kích hoạt premium)', value: 'script' },
                        { name: '🔄 Key Reset Máy (đổi máy tính)', value: 'reset' }
                    )
            )
            .addStringOption(option =>
                option.setName('key')
                    .setDescription('Key tùy chỉnh (để trống để tự tạo)')
                    .setRequired(false)
            )
            .addIntegerOption(option =>
                option.setName('amount')
                    .setDescription('Số lượng key (mặc định 1, tối đa 10)')
                    .setRequired(false)
                    .setMinValue(1)
                    .setMaxValue(10)
            ),

        // /redeem - Người dùng nhập key
        new SlashCommandBuilder()
            .setName('redeem')
            .setDescription('Nhập key để kích hoạt Premium')
            .addStringOption(option =>
                option.setName('key')
                    .setDescription('Key bạn đã mua')
                    .setRequired(true)
            ),

        // /resethwid - Reset HWID
        new SlashCommandBuilder()
            .setName('resethwid')
            .setDescription('Reset HWID')
            .addSubcommand(sub =>
                sub.setName('client')
                    .setDescription('Reset HWID client (miễn phí)')
            )
            .addSubcommand(sub =>
                sub.setName('machine')
                    .setDescription('Reset HWID máy (cần key reset)')
                    .addStringOption(option =>
                        option.setName('reset_key')
                            .setDescription('Key reset bạn đã mua')
                            .setRequired(true)
                    )
            ),

        // /getscript - Lấy script hoàn chỉnh
        new SlashCommandBuilder()
            .setName('getscript')
            .setDescription('Nhận script hoàn chỉnh để chạy')
    ];

    await client.application.commands.set(commands);
    console.log('✅ Slash commands registered');
});

// ====== KIỂM TRA ADMIN ======
async function isAdmin(userId) {
    const guild = client.guilds.cache.get(CONFIG.GUILD_ID);
    const member = await guild.members.fetch(userId);
    return member.roles.cache.has(CONFIG.ADMIN_ROLE_ID);
}

// ====== GỬI DM ======
async function sendDM(userId, content, embed = null) {
    try {
        const user = await client.users.fetch(userId);
        if (embed) {
            await user.send({ content, embeds: [embed] });
        } else {
            await user.send(content);
        }
        return true;
    } catch (error) {
        console.log('Không thể gửi DM:', error);
        return false;
    }
}

// ====== XỬ LÝ LỆNH ======
client.on('interactionCreate', async interaction => {
    if (!interaction.isCommand()) return;

    const { commandName, user } = interaction;

    // ---------- /addkey ----------
    if (commandName === 'addkey') {
        if (!await isAdmin(user.id)) {
            return interaction.reply({ content: '❌ Bạn không có quyền!', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });

        const keyType = interaction.options.getString('type');
        const customKey = interaction.options.getString('key');
        const amount = interaction.options.getInteger('amount') || 1;

        const generatedKeys = [];

        for (let i = 0; i < amount; i++) {
            let shortKey = customKey;
            if (!shortKey || i > 0) {
                const random = crypto.randomBytes(6).toString('hex').substring(0, 8);
                shortKey = `${keyType}_${random}`;
            }

            const exist = await pool.query('SELECT * FROM redeem_keys WHERE short_key = $1', [shortKey]);
            if (exist.rows.length > 0) {
                shortKey = `${keyType}_${crypto.randomBytes(6).toString('hex').substring(0, 8)}`;
            }

            await pool.query('INSERT INTO redeem_keys (short_key, key_type) VALUES ($1, $2)', [shortKey, keyType]);
            generatedKeys.push(shortKey);
        }

        const typeLabel = keyType === 'script' ? '🔑 Key Script' : '🔄 Key Reset Máy';
        const embed = new EmbedBuilder()
            .setColor(keyType === 'script' ? 0x00FF00 : 0xFFA500)
            .setTitle('✅ Key đã được tạo!')
            .setDescription(`**Loại:** ${typeLabel}\n**Số lượng:** ${generatedKeys.length}\n\n` + generatedKeys.map(k => `\`${k}\``).join('\n'))
            .setFooter({ text: `Được tạo bởi ${user.username}` })
            .setTimestamp();

        const dmSent = await sendDM(user.id, '📬 Bạn vừa tạo key mới:', embed);
        if (dmSent) {
            await interaction.editReply({ content: '✅ Đã tạo key! Kiểm tra DM nhé! 📬', ephemeral: true });
        } else {
            await interaction.editReply({ embeds: [embed] });
        }
    }

    // ---------- /redeem ----------
    if (commandName === 'redeem') {
        const shortKey = interaction.options.getString('key');
        await interaction.deferReply({ ephemeral: true });

        const result = await pool.query('SELECT * FROM redeem_keys WHERE short_key = $1 AND used = FALSE', [shortKey]);
        if (result.rows.length === 0) {
            return interaction.editReply('❌ Key không hợp lệ hoặc đã được sử dụng.');
        }

        const keyData = result.rows[0];
        if (keyData.key_type === 'reset') {
            return interaction.editReply('❌ Key này là Key Reset Máy, không dùng để kích hoạt Premium.\nDùng `/resethwid machine <key>` để reset máy.');
        }

        await pool.query('UPDATE redeem_keys SET used = TRUE, used_by = $1 WHERE short_key = $2', [user.id, shortKey]);

        const longKey = crypto.randomBytes(16).toString('hex');
        const resetKey = crypto.randomBytes(8).toString('hex');

        await pool.query('INSERT INTO premium_keys (long_key, discord_id, reset_key) VALUES ($1, $2, $3)', [longKey, user.id, resetKey]);
        await pool.query('INSERT INTO users (discord_id, premium) VALUES ($1, TRUE) ON CONFLICT (discord_id) DO UPDATE SET premium = TRUE', [user.id]);

        const guild = client.guilds.cache.get(CONFIG.GUILD_ID);
        const member = await guild.members.fetch(user.id);
        const role = guild.roles.cache.get(CONFIG.PREMIUM_ROLE_ID);
        if (role) await member.roles.add(role);

        const embed = new EmbedBuilder()
            .setColor(0x00FF00)
            .setTitle('✅ Kích hoạt thành công!')
            .setDescription(`**Key dài:** \`${longKey}\`\n**Key reset máy:** \`${resetKey}\`\n\n⚠️ Giữ key reset an toàn!`)
            .setTimestamp();
        await interaction.editReply({ embeds: [embed] });
    }

    // ---------- /resethwid ----------
    if (commandName === 'resethwid') {
        const sub = interaction.options.getSubcommand();
        await interaction.deferReply({ ephemeral: true });

        if (sub === 'client') {
            await pool.query('UPDATE premium_keys SET hwid_client = NULL WHERE discord_id = $1', [user.id]);
            await interaction.editReply('✅ Đã reset HWID Client.');
        }

        if (sub === 'machine') {
            const resetKey = interaction.options.getString('reset_key');
            
            const result = await pool.query('SELECT * FROM redeem_keys WHERE short_key = $1 AND used = FALSE AND key_type = "reset"', [resetKey]);
            if (result.rows.length > 0) {
                await pool.query('UPDATE redeem_keys SET used = TRUE, used_by = $1 WHERE short_key = $2', [user.id, resetKey]);
                await pool.query('UPDATE premium_keys SET hwid_machine = NULL WHERE discord_id = $1', [user.id]);
                await interaction.editReply('✅ Đã reset HWID Máy.');
            } else {
                const userResult = await pool.query('SELECT reset_key FROM premium_keys WHERE discord_id = $1', [user.id]);
                if (userResult.rows.length > 0 && userResult.rows[0].reset_key === resetKey) {
                    const newResetKey = crypto.randomBytes(8).toString('hex');
                    await pool.query('UPDATE premium_keys SET hwid_machine = NULL, reset_key = $1 WHERE discord_id = $2', [newResetKey, user.id]);
                    await interaction.editReply(`✅ Đã reset HWID Máy.\n🔄 Key reset mới: \`${newResetKey}\``);
                } else {
                    await interaction.editReply('❌ Key reset không hợp lệ!');
                }
            }
        }
    }

    // ---------- /getscript ----------
    if (commandName === 'getscript') {
        await interaction.deferReply({ ephemeral: true });

        const result = await pool.query('SELECT * FROM premium_keys WHERE discord_id = $1', [user.id]);
        if (result.rows.length === 0) {
            return interaction.editReply('❌ Bạn chưa có Premium! Dùng /redeem để kích hoạt.');
        }

        const userData = result.rows[0];
        const discordId = user.id;
        const key = userData.long_key;

        // ← THAY LINK NÀY BẰNG LINK LOADER CỦA BẠN
        const loaderUrl = 'https://pastebin.com/raw/YOUR_LOADER_LINK';
        
        const fullScript = `_G.DiscordID = "${discordId}"\n_G.Key = "${key}"\nloadstring(game:HttpGet("${loaderUrl}"))()`;

        const embed = new EmbedBuilder()
            .setColor(0x00BFFF)
            .setTitle('📜 Script Premium')
            .setDescription(`**Copy toàn bộ code dưới đây và paste vào executor:**\n\`\`\`lua\n${fullScript}\n\`\`\``)
            .setFooter({ text: '⚠️ Không chia sẻ code này với người khác!' })
            .setTimestamp();
        await interaction.editReply({ embeds: [embed] });
    }
});

client.login(CONFIG.DISCORD_TOKEN);