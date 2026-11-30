-- Former default title: renamed only where the administrator never changed it
UPDATE settings SET value = 'Crispy Portal'
 WHERE key = 'site_title' AND value = 'SSO Dashboard';
