// Chave "Quero alugar / Quero anunciar" da landing page.
(function () {
  var raiz = document.documentElement;
  var botoes = document.querySelectorAll('[data-escolher]');
  var vitrine = document.querySelector('.vitrine');

  function mostrar(publico) {
    raiz.dataset.ver = publico;
    botoes.forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.escolher === publico)); });
  }

  botoes.forEach(function (b) {
    b.addEventListener('click', function () {
      if (raiz.dataset.ver === b.dataset.escolher) return;
      mostrar(b.dataset.escolher);
      history.replaceState(null, '', b.dataset.escolher === 'anunciar' ? '#anunciar' : location.pathname);
      vitrine.classList.remove('trocou');
      void vitrine.offsetWidth; // reinicia a animação das etiquetas
      vitrine.classList.add('trocou');
    });
  });

  window.addEventListener('hashchange', function () {
    if (location.hash === '#anunciar' || location.hash === '#alugar') mostrar(location.hash.slice(1));
  });

  // No celular a tabela vira blocos; cada célula precisa saber de qual coluna veio.
  document.querySelectorAll('.comparativo').forEach(function (tabela) {
    var titulos = tabela.querySelectorAll('thead th');
    tabela.querySelectorAll('tbody tr').forEach(function (linha) {
      linha.querySelectorAll('td').forEach(function (celula, i) { celula.dataset.rotulo = titulos[i].textContent; });
    });
  });

  mostrar(raiz.dataset.ver);
})();
