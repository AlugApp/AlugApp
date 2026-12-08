import { linksNavegacao } from '../localAluguel';

jest.mock('../supabaseClient', () => ({ supabase: {} }));

test('usa o endereço codificado quando não há coordenadas', () => {
  const l = linksNavegacao({ endereco: 'Rua A, 10, Brasília', latitude: null, longitude: null });
  expect(l.waze).toBe('https://waze.com/ul?q=Rua%20A%2C%2010%2C%20Bras%C3%ADlia&navigate=yes');
  expect(l.google).toBe('https://www.google.com/maps/dir/?api=1&destination=Rua%20A%2C%2010%2C%20Bras%C3%ADlia');
  expect(l.apple).toBe('https://maps.apple.com/?daddr=Rua%20A%2C%2010%2C%20Bras%C3%ADlia');
});

test('prefere as coordenadas', () => {
  const l = linksNavegacao({ endereco: 'x', latitude: -15.7, longitude: -47.9 });
  expect(l.waze).toBe('https://waze.com/ul?ll=-15.7%2C-47.9&navigate=yes');
  expect(l.google).toContain('destination=-15.7%2C-47.9');
  expect(l.apple).toContain('daddr=-15.7%2C-47.9');
});
