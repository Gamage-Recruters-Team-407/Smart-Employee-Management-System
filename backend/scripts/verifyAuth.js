import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import path from 'path';
import { fileURLToPath } from 'url';
import User from '../models/User.js';
import Employee from '../models/Employee.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function verifyAuthFlow() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to MongoDB.\n');

  const testEmails = ['nimnasilva29@gmail.com', 'yashodakulathunga8@gmail.com'];
  const testPassword = 'TempPassword123!';

  for (const email of testEmails) {
    console.log(`========================================`);
    console.log(`Testing: ${email}`);

    // 1. Check in User collection
    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      console.log(`❌ User collection: Not found`);
      continue;
    }
    console.log(`✅ User collection: Found [ID: ${user._id}, Name: ${user.name}, Role: ${user.role}]`);

    // 2. Check in Employee collection
    const employee = await Employee.findOne({ email });
    if (!employee) {
      console.log(`❌ Employee collection: Not found`);
    } else {
      console.log(`✅ Employee collection: Found [EmpID: ${employee.employeeId}, Linked userId: ${employee.userId}]`);
      const isLinked = String(employee.userId) === String(user._id);
      console.log(`   Link match: ${isLinked ? '✅ Linked correctly' : '❌ ID mismatch'}`);
    }

    // 3. Test Password Comparison (Login simulation)
    const isMatch = await bcrypt.compare(testPassword, user.password);
    console.log(`🔑 Login password check ('${testPassword}'): ${isMatch ? '✅ MATCH (Login will succeed)' : '❌ FAIL'}`);

    // 4. Test Forgot Password readiness
    console.log(`📧 Forgot password readiness: ✅ Account exists and ready to receive reset code`);
    console.log(`========================================\n`);
  }

  await mongoose.disconnect();
}

verifyAuthFlow().catch(err => {
  console.error(err);
  process.exit(1);
});
