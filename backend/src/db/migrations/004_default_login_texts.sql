-- Former French default texts of the login page, stored by versions before 1.2.0.
-- Cleared only where the administrator never changed them: the page then shows
-- the default text in the visitor's language.
UPDATE settings SET value = ''
 WHERE (key = 'login_btn_text' AND value = 'Se connecter avec SSO')
    OR (key = 'login_subtitle' AND value = 'Connectez-vous via votre organisation');
