# Entrega ou Retirada com local no chat

## Intenção
Facilitar a logística: cada aluguel tem uma modalidade e um ponto navegável.

## Decisões aprovadas
- Uma modalidade por aluguel: `retirada` (sempre disponível) ou `entrega` (só se o anúncio tem "Entrega incluída").
- Ponto padrão vem do cadastro: retirada = endereço do dono; entrega = endereço de quem aluga.
- Quem é dono do ponto pode trocar (localização atual ou outro endereço), até o recebimento ser confirmado. O cadastro não muda.
- O chat avisa quando o local muda.
- O ponto só aparece depois do pagamento aprovado, só para as duas partes.
- Links: Waze, Google Maps, Apple Maps. Devolução no mesmo ponto.

## Fora do escopo
Rastreamento em tempo real, frete, mapa embutido.

## Abordagens
1. Endereço digitado a cada aluguel: mais controle, mais um passo.
2. Direto do cadastro, com troca opcional: **escolhida**.
