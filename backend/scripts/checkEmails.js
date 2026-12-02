import dotenv from 'dotenv';
import mongoose from 'mongoose';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function checkEmails() {
  const uri = process.env.MONGO_URI;
  if (!uri) {
    console.error('MONGO_URI is missing from .env');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const emails = ['nimnasilva29@gmail.com', 'yashodakulathunga8@gmail.com'];
  
  console.log('Target emails:', emails);
  
  const users = await db.collection('users').find({
    email: { $in: emails }
  }).toArray();
  
  console.log('\n--- USERS COLLECTION ---');
  if (users.length === 0) {
    console.log('No matching users found in "users" collection.');
  } else {
    users.forEach(u => console.log(`Found User: ${u.email} | Name: ${u.name} | Role: ${u.role} | ID: ${u._id}`));
  }

  const employees = await db.collection('employees').find({
    email: { $in: emails }
  }).toArray();

  console.log('\n--- EMPLOYEES COLLECTION ---');
  if (employees.length === 0) {
    console.log('No matching employees found in "employees" collection.');
  } else {
    employees.forEach(e => console.log(`Found Employee: ${e.email} | Name: ${e.firstName} ${e.lastName} | EmployeeID: ${e.employeeId} | Role: ${e.role} | Department: ${e.department} | userId: ${e.userId || 'None'}`));
  }

  const userIds = employees.map(e => e.userId).filter(Boolean);
  if (userIds.length > 0) {
    const linkedUsers = await db.collection('users').find({ _id: { $in: userIds } }).toArray();
    console.log('\n--- LINKED USERS IN USERS COLLECTION ---');
    if (linkedUsers.length === 0) {
      console.log('None of the linked user IDs exist in the users collection (orphaned userId).');
    } else {
      linkedUsers.forEach(u => console.log(`Linked User: ${u.email} | Name: ${u.name} | Role: ${u.role} | ID: ${u._id}`));
    }
  }

  await mongoose.disconnect();
}

checkEmails().catch(err => {
  console.error(err);
  process.exit(1);
});
