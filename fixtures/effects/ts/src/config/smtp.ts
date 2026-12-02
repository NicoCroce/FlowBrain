export const smtp = () => ({
  host: process.env.SMTP_HOST,
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
  level: process.env.LOG_LEVEL,
});
