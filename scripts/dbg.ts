import { newGame } from '../src/engine/setup';
import { legalPlanningActions, placeOrder, nextPlanningSeat, countPlacedOrders } from '../src/engine/game';
let g = newGame('base+bw', ['raynor','tassadar','overmind'] as any, 9111);
g.factions.raynor!.eventCardsInPlay = ['event-unexpected-action'];
for (let i = 0; i < 30; i++) {
  const seat = nextPlanningSeat(g);
  console.log(i, seat, seat && legalPlanningActions(g, seat).map(a=>a.type+a.kind).slice(0,5).join(','), countPlacedOrders(g,'raynor'),countPlacedOrders(g,'tassadar'),countPlacedOrders(g,'overmind'));
  if (!seat) break;
  const legal = legalPlanningActions(g, seat).filter((a) => a.kind !== 'defend' && a.type !== 'skip');
  if (legal.length === 0) break;
  g = placeOrder(g, seat, legal[0]!);
}
