import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import User from '../models/User.js';
import Employee from '../models/Employee.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const TARGET_EMAILS = [
  'nimnasilva29@gmail.com',
  'yashodakulathunga8@gmail.com'
];

const DEFAULT_TEMP_PASSWORD = 'TempPassword123!';

async function createAccounts() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    throw new Error('MONGO_URI is missing in .env');
  }

  await mongoose.connect(uri);
  console.log('Connected to MongoDB.\n');

  const hashedPassword = await bcrypt.hash(DEFAULT_TEMP_PASSWORD, 12);

  for (const email of TARGET_EMAILS) {
    const normalizedEmail = email.toLowerCase().trim();
    console.log(`Processing: ${normalizedEmail}`);

    // 1. Find employee
    const employee = await Employee.findOne({ email: normalizedEmail });
    if (!employee) {
      console.log(`❌ Employee record not found for: ${normalizedEmail}`);
      continue;
    }

    const fullName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || 'Employee';

    // 2. Check if user already exists
    let user = await User.findOne({ email: normalizedEmail });
    if (user) {
      console.log(`ℹ️ User already exists for ${normalizedEmail} (ID: ${user._id})`);
    } else {
      user = await User.create({
        name: fullName,
        email: normalizedEmail,
        password: hashedPassword,
        role: employee.role || 'Employee',
        isVerified: true,
      });
      console.log(`✅ Created User account: ${user.name} (${user.email}) [ID: ${user._id}]`);
    }

    // 3. Link employee to user
    employee.userId = user._id;
    await employee.save();
    console.log(`🔗 Successfully linked Employee (${employee.employeeId}) to User (${user._id})\n`);
  }

  console.log('--- SUMMARY ---');
  for (const email of TARGET_EMAILS) {
    const u = await User.findOne({ email });
    const e = await Employee.findOne({ email });
    console.log(`Email: ${email}`);
    console.log(`  User: ${u ? `Found (ID: ${u._id}, Role: ${u.role})` : 'NOT FOUND'}`);
    console.log(`  Employee: ${e ? `Found (EmpID: ${e.employeeId}, userId: ${e.userId})` : 'NOT FOUND'}`);
  }

  await mongoose.disconnect();
  console.log('\nDone.');
}

createAccounts().catch(err => {
  console.error('Error creating accounts:', err);
  process.exit(1);
});
