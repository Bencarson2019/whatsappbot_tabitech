import nodemailer from 'nodemailer';

const TEXT = {
  fr: {
    resetSubject: (code) => `${code} est votre code WA Desk AI`,
    reset: (code) => `Bonjour,\n\nVotre code pour choisir un nouveau mot de passe est : ${code}\n\nIl est valable 15 minutes et ne sert qu'une fois. Ne le donnez à personne, même à quelqu'un qui dit travailler pour nous.\n\nSi vous n'avez rien demandé, ignorez ce message : votre mot de passe reste le même.\n\nWA Desk AI`,
    changedSubject: 'Votre mot de passe WA Desk AI a été modifié',
    changed: "Bonjour,\n\nVotre mot de passe vient d'être modifié et tous vos appareils ont été déconnectés.\n\nSi ce n'était pas vous, prévenez tout de suite le responsable de votre compte.\n\nWA Desk AI"
  },
  en: {
    resetSubject: (code) => `${code} is your WA Desk AI code`,
    reset: (code) => `Hello,\n\nYour code to choose a new password is: ${code}\n\nIt works for 15 minutes and only once. Do not give it to anyone, even someone who says they work for us.\n\nIf you did not ask for this, ignore this message: your password stays the same.\n\nWA Desk AI`,
    changedSubject: 'Your WA Desk AI password was changed',
    changed: 'Hello,\n\nYour password was just changed and all your devices were signed out.\n\nIf this was not you, tell your account owner right away.\n\nWA Desk AI'
  }
};
const texts = (lang) => (lang === 'en' ? TEXT.en : TEXT.fr);

/**
 * Sends account emails through any SMTP mailbox. Returns null (feature off) when SMTP_HOST is not set; a half-filled
 * configuration stops the start, so it cannot fail silently later.
 *   SMTP_HOST, SMTP_PORT (465 = TLS from the start, default; 587 = STARTTLS, required), SMTP_USER, SMTP_PASSWORD, MAIL_FROM
 */
export function createMailerFromEnv(env, { createTransport = nodemailer.createTransport } = {}) {
  const { SMTP_HOST: host, SMTP_PORT = '465', SMTP_USER: user, SMTP_PASSWORD: pass, MAIL_FROM: from } = env;
  if (!host) return null;
  const port = Number(SMTP_PORT);
  if (!user || !pass || !from || !Number.isInteger(port)) {
    throw new Error('SMTP_HOST is set, so SMTP_USER, SMTP_PASSWORD and MAIL_FROM are required (SMTP_PORT must be a number)');
  }
  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 20_000
  });

  /** Never throws: the visitor has already been answered. The code itself is never logged. */
  async function send(to, subject, text, kind) {
    try {
      await transport.sendMail({ from, to: { name: '', address: to }, subject, text });
      return true;
    } catch (err) {
      console.error('account email not sent', { kind, error: err.message });
      return false;
    }
  }
  return {
    sendResetCode: (to, code, lang) => send(to, texts(lang).resetSubject(code), texts(lang).reset(code), 'reset_code'),
    sendPasswordChanged: (to, lang) => send(to, texts(lang).changedSubject, texts(lang).changed, 'password_changed')
  };
}
