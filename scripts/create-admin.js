'use strict';

const readline = require('readline');
const { pool } = require('../src/config/db');
const {
  validatePasswordStrength,
  hashPassword,
  comparePassword,
} = require('../src/utils/password.util');
const { logAuditEvent } = require('../src/utils/audit.util');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function promptText(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function promptPassword(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      return reject(new Error('Interactive TTY terminal is required for password entry.'));
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let password = '';

    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(password);
        return;
      }

      // Ctrl+C
      if (ch === '\u0003') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        reject(new Error('Operation cancelled by user.'));
        return;
      }

      // Backspace / Delete
      if (ch === '\u0008' || ch === '\u007f') {
        if (password.length > 0) {
          password = password.slice(0, -1);
          process.stdout.write('\b \b');
        }
        return;
      }

      password += ch;
      process.stdout.write('*');
    };

    stdin.on('data', onData);
  });
}

async function main() {
  const allowAdditional = process.argv.includes('--allow-additional');
  let authorizingAdminId = null;

  try {
    console.log('\n=== Student Placement Management System — Secure Admin Creation ===\n');

    // 1. Check whether an active admin already exists
    const [adminCountRows] = await pool.query(
      "SELECT COUNT(*) AS count FROM users WHERE role = 'admin' AND is_active = TRUE"
    );
    const activeAdminCount = Number(adminCountRows[0]?.count || 0);

    if (activeAdminCount > 0) {
      if (!allowAdditional) {
        console.error(
          'Error: An active Admin account already exists.\n' +
            'To prevent unauthorized admin creation, re-run with `--allow-additional` ' +
            'and authenticate with an existing active Admin account.'
        );
        process.exitCode = 1;
        return;
      }

      console.log('An active Admin account already exists. Verify an existing Admin to continue:\n');
      const existingEmail = (await promptText('Existing Admin Email: ')).toLowerCase();
      const existingPassword = await promptPassword('Existing Admin Password: ');

      const [existingRows] = await pool.query(
        "SELECT user_id, password_hash FROM users WHERE LOWER(email) = ? AND role = 'admin' AND is_active = TRUE LIMIT 1",
        [existingEmail]
      );

      if (
        existingRows.length === 0 ||
        !(await comparePassword(existingPassword, existingRows[0].password_hash))
      ) {
        console.error('\nError: Existing Admin verification failed. Aborting.');
        process.exitCode = 1;
        return;
      }

      authorizingAdminId = existingRows[0].user_id;
      console.log('\nExisting Admin verified. Enter new Admin details:\n');
    }

    // 2. Collect new Admin details interactively
    const email = (await promptText('New Admin Email: ')).toLowerCase();
    if (!EMAIL_REGEX.test(email) || email.length > 100) {
      console.error('Error: Invalid email address.');
      process.exitCode = 1;
      return;
    }

    const fullName = await promptText('Full Name: ');
    if (!fullName || fullName.length > 100) {
      console.error('Error: Full Name is required (max 100 characters).');
      process.exitCode = 1;
      return;
    }

    const designationInput = await promptText('Designation [Placement Officer]: ');
    const designation = (designationInput || 'Placement Officer').slice(0, 100);

    const phoneInput = await promptText('Phone (optional): ');
    const phone = phoneInput ? phoneInput.slice(0, 15) : null;

    const password = await promptPassword('Password (min 10 chars, upper/lower/digit/special): ');
    const strength = validatePasswordStrength(password, { minLength: 10 });
    if (!strength.valid) {
      console.error(`Error: ${strength.errors.join(' ')}`);
      process.exitCode = 1;
      return;
    }

    const confirmPassword = await promptPassword('Confirm Password: ');
    if (password !== confirmPassword) {
      console.error('Error: Passwords do not match.');
      process.exitCode = 1;
      return;
    }

    // 3. Create Admin + Placement Officer profile + Audit Log atomically
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [dupRows] = await conn.query(
        'SELECT user_id FROM users WHERE LOWER(email) = ? LIMIT 1 FOR UPDATE',
        [email]
      );
      if (dupRows.length > 0) {
        await conn.rollback();
        console.error('Error: A user with this email already exists.');
        process.exitCode = 1;
        return;
      }

      const passwordHash = await hashPassword(password);
      const [userResult] = await conn.query(
        "INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'admin')",
        [email, passwordHash]
      );
      const newUserId = userResult.insertId;

      const [officerResult] = await conn.query(
        `INSERT INTO placement_officers (user_id, full_name, designation, phone)
         VALUES (?, ?, ?, ?)`,
        [newUserId, fullName, designation, phone]
      );

      await logAuditEvent(
        {
          actorUserId: authorizingAdminId || newUserId,
          action: 'ADMIN_CREATED_CLI',
          entityType: 'placement_officer',
          entityId: officerResult.insertId,
          details: {
            created_user_id: newUserId,
            email,
            additional_admin: activeAdminCount > 0,
          },
          ipAddress: 'CLI',
        },
        conn
      );

      await conn.commit();

      console.log('\nAdmin account created successfully:');
      console.log(`  User ID    : ${newUserId}`);
      console.log(`  Officer ID : ${officerResult.insertId}`);
      console.log(`  Email      : ${email}`);
      console.log(`  Role       : admin\n`);
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    console.error(`\nFailed to create Admin account: ${err.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main();
