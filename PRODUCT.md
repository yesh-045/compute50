# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Depot coordinators supplying remote posts in Arunachal Pradesh. They choose which shipments to send early when rain, demand, and a shared fleet of two trucks change the plan.

## Product Purpose

Monsoon Ready shows when ration kits, drinking water, and hygiene kits run out at three posts, and compares an early dispatch with the routine arrival.

## Positioning

A 72-hour replay: stock on hand, a typical rate and a surge rate, inbound loads, and a foothill closure from H12 to H60. The coordinator approves, holds, or escalates. The running projection is deterministic.

## Operating Context

Posts are Foothill in Papum Pare, Valley in Lower Subansiri, and Ridge in West Kameng. The depot sits near Itanagar. Scenarios are Normal, Forecast closure, Demand surge, and Late field report. Decisions stay in the session.

## Capabilities and Constraints

The desk uses the Compute50 Python forecasting, routing and dispatch engine through `/api/planning/desk`. The map uses OpenFreeMap and shows illustrative corridors. The dashboard uses synthetic inputs, and approvals stay in the browser session. The equipment-telemetry slide in CATHACK.pdf is a different system and is not part of this desk.

## Brand Commitments

The name is Monsoon Ready. The operations screen follows the supplied reference: thin neutral type, white cards on a light gray field, black and blue actions, a hex coverage cluster, and a dot-field stock chart.

## Evidence on Hand

CATHACK.pdf and the three reference screenshots. Figures on screen come from the in-app replay. They are not measured field results.

## Product Principles

- The next dispatch is the job.
- Show the empty hour, the arrival, and the truck left for the other posts.
- A stale count or a closed road stays visible until the replay clears it.
- The desk should scan in one pass.
