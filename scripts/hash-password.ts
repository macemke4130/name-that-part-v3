// Usage: npm run hash-password -- 'the-password' [email]
// Prints the SQL to store a hashed admin password.
import { hashPassword } from "../server/passwords.ts";

const [password, email = "you@example.com"] = process.argv.slice(2);
if (!password) {
  console.error("Usage: npm run hash-password -- 'the-password' [email]");
  process.exit(1);
}

const hash = await hashPassword(password);
console.log(`UPDATE admin SET password = '${hash}' WHERE email_address = '${email.replaceAll("'", "''")}';`);
