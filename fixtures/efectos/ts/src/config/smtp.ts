export const smtp = () => ({
  host: process.env.SMTP_HOST,
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
  nivel: process.env.LOG_LEVEL,
});
