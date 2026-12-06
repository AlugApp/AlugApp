/* Service worker do AlugApp só para os avisos do navegador (#202).
 * Não guarda cache e não intercepta nenhuma requisição: o site continua
 * sempre vindo da Vercel. Tocar no aviso traz a aba do AlugApp para a frente
 * (ou abre o site, se ela tiver sido fechada). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((abas) => {
      for (const aba of abas) {
        if ('focus' in aba) return aba.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow('/') : undefined;
    })
  );
});
