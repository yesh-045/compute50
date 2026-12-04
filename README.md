# compute50

## Run the Monsoon Ready dashboard

Install the Python and Node dependencies from the repository root.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm ci
npm run build
.\.venv\Scripts\python.exe -m uvicorn compute50.data_collection.api:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000`. For frontend development, run `npm run dev` in a second terminal with the Python server running. Vite forwards `/api` to port 8000.

The dashboard uses a three-post, three-supply synthetic scenario. The planner shares two trucks and depot inventory across all items. A truck can carry a mix of supplies and stays committed through its return. In this simulation, a litre or a kit each uses one unit of payload capacity. The optimizer evaluates four-hour dispatch slots plus the current hour and each destination's earliest feasible departure. The map shows illustrative corridors, and imported field data stays in the separate collection API until it is used to construct a verified planning snapshot.

On **Dispatch**, compare routine and optimized forecasts, then approve a truckload or escalate a supply line. Approving a load reserves the truck and all items aboard. **Shipments** and **Depot** distinguish arrival from return. **Replay** and **Analysis** display forecasts and trade-offs from the Python engine.

### From a field report to a revised dispatch

1. Open **Field reports**. Optionally check regional rainfall from Open-Meteo, then enter the source and effective replay hour for a stock count, demand estimate, confirmed external arrival, road closure or reopening, or truck outage or restoration. [Open-Meteo forecast API](https://open-meteo.com/en/docs)
2. Select the evidence level. Verified reports affect planning. Forecast road closures, demand and truck outages affect planning as assumptions. Unverified reports stay visible in Alerts and the report log. A rainfall forecast can be cited as context for a report. Road status comes from the explicit restriction entered by the coordinator.
3. Review the new shortages and load assignments. A stock count replaces opening stock at its effective hour, before that hour's arrivals and consumption. A demand update changes the hourly rate from its effective hour onward. Use **Plan for 50% higher demand** to optimize for the surge case and evaluate that same schedule under both demand levels.
4. Review any affected approval in **Shipments**. Unsafe arrivals are withheld from stock projections. An undeparted load can be released. A truck whose earlier trip is at risk stays reserved for coordinator follow-up, and subsequent bookings on that truck are flagged.

Reports, approvals and the replay hour survive a reload in the same browser. Changing the scenario clears approvals and escalations while keeping the reports. **Reset workspace** clears the saved simulation. Replay hours represent a simulation clock. The weather card shows real forecast timestamps in IST separately.

### Delivery workspaces

- **Driver** (`/#driver`) shows approved loads by truck, the manifest, and the route. Record departure, the delivery recipient and quantities actually received, then the truck's return. A tracked truck stays reserved until return is recorded. Unreceived quantities stay out of post stock.
- **Delivery company** (`/#delivery-company`) assigns driver names to trucks, shows fleet availability, and filters the dispatch board by shipment status. The board shows the driver receipt and recorded return beside the planned delivery.
- **Incidents** (`/#incidents`) accepts a report with or without a related load. Reports include priority, time, location, reporter, and description. A coordinator can acknowledge or resolve a report. Verifying a road closure or truck outage updates planning. Resolving it ends that incident's restriction while leaving separate restrictions in effect.

Start by approving a load in **Dispatch**. Use the same browser profile for the three workspaces. They share the same saved simulation and synchronize across tabs. The driver assignment is a display name, and the recipient entry is a simulation receipt. Separate devices, accounts, GPS tracking, and signed proof of delivery require operational services.

| Problem statement requirement | Implemented |
| --- | --- |
| Changing demand and incomplete inventory | EWMA and fallback forecasts, count freshness, effective-hour stock and demand reports, confirmed arrivals, and review-only unverified reports |
| Weather and access disruption | Regional rainfall forecast, sourced road restrictions, reopening windows, and round-trip route checks |
| Shared transport and supply | CP-SAT assigns mixed loads across two trucks and limited depot stock, using updated availability and approved commitments |
| Decisions under uncertainty | Routine and optimized outcomes, a surge-protected planning option, shortage alerts, and coordinator approval and escalation |

The hosted workspace is a simulation. Field identity verification, multi-user persistence, authoritative road geometry and automatic field or bulletin synchronization require operational integrations. The existing collection API is available for local ETL work. Imported rows require a verified mapping into planning data before use.

### Hosted simulation

`vercel.json` builds the dashboard and serves the Python planner at `/api/planning/desk` on the same origin. The hosted entry point exposes the simulation planner. `.vercelignore` excludes the SQLite database, collection service and local environment files from deployment.

After linking the checkout to the Vercel project, run `vercel deploy --prod` from the repository root to publish the current source.

## Run the two-post simulation

Use Python 3.12. From the repository root in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m compute50
.\.venv\Scripts\python.exe -m compute50 --json
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

The 48-hour demo uses one depot with 300 L of water, one 180 L truck, and two fictional posts. Each post consumes 5 L per hour. The forecast closes both directions of Post B's road from hour 8 until hour 36. Loading and unloading take zero time. Deliveries arrive before consumption for that hour. The truck can finish a road segment at hour 8 or enter it at hour 36.

| Dispatch policy | Post A arrival | Post B arrival | Water demand unmet | Shortage duration |
| --- | ---: | ---: | ---: | ---: |
| Routine, earliest stockout first | 2h | 40h | 80 L | 16 post-hours |
| Predictive, optimized with the closure forecast | 10h | 4h | 0 L | 0 post-hours |
| CP-SAT with Post A forced first | 2h | 40h | 80 L | 16 post-hours |

Routine and predictive dispatch each load 180 L for A and 120 L for B. In the predictive schedule, the truck serves B at hour 4 and returns just as the road closes. It then reaches A at hour 10, two hours before A runs out. The forced A-first solve sends only 40 L to B because the remaining eight hours require 40 L. Water missed before arrival counts as unmet demand and does not carry forward.

The engine reads a synthetic network snapshot, forecasts hourly demand with EWMA, and uses a time-expanded road graph to generate round trips. CP-SAT minimizes unmet demand, then truck hours, trip count, departure time, and litres dispatched in that order. The report replays the same schedules under normal access, a 60% demand surge, the closure, and loss of the truck. For example, normal access does not move the routine plan's scheduled hour-36 dispatch. The replay holds a trip at the depot if it cannot safely finish on schedule and reports per-post shortages.

This prototype models one depot and one commodity using integer hours and litres. It uses no live feeds or database. Scenario replay measures the consequences of fixed schedules. It does not solve a robust plan across scenarios.

### Demand and stockout forecasting

The 72-hour forecast starts with the latest verified stock count and subtracts recorded usage since that count. Usage timestamps mark the end of each hourly observation. The demo starts with counts of 70 L and 130 L observed two hours earlier. Two recorded hours of usage bring them to 60 L and 120 L at the planning snapshot.

`prepare_inventory` validates units and timestamps, deduplicates reports, and applies the latest update for each confirmed inbound shipment. It flags stale and missing inputs. With fewer than three verified observations in the last 24 hours, it uses a configured fallback rate. When a count or demand estimate is unavailable, it returns the input issues and withholds that post's forecast. An overdue shipment needs a receipt or revised ETA before its litres can count toward projected coverage.

The JSON report includes 72-hour typical and surge forecasts, with shortage windows, unmet litres, and the age of the inputs. Surge demand is 60% above the typical hourly rate. The earliest feasible arrival comes from the 48-hour trip candidates and shows when a truck could reach each post before the optimizer allocates the shared truck. Re-run preparation and planning with the latest reports to refresh the result.

## Route a custom network

Save a JSON snapshot and run `python -m compute50 --snapshot snapshot.json --json`. The report includes routine and optimized plans, the earliest feasible delivery for each post, and any shortage left after dispatch. An arrival of `null` means no truck can complete a round trip within the horizon. The earliest arrival considers road and vehicle availability before the planner allocates trucks and stock.

```json
{
  "horizon": 24,
  "depot": "Depot",
  "depot_stock": 100,
  "posts": [
    {"name": "Hill", "stock": 30, "consumption": [4, 5, 5], "confirmed_arrivals": [[10, 15]]}
  ],
  "vehicles": [
    {"name": "Truck", "capacity": 80, "available_at": 0, "commitments": [{"start": 12, "end": 16}]}
  ],
  "roads": [
    {"name": "out", "source": "Depot", "destination": "Hill", "hours": 2},
    {"name": "back", "source": "Hill", "destination": "Depot", "hours": 2,
     "closures": [{"start": 2, "end": 5}],
     "travel_times": [{"window": {"start": 5, "end": 8}, "hours": 3}]}
  ],
  "waiting_nodes": ["Hill"]
}
```

- Roads are directed. Give each road, post, and vehicle a unique name within its group. Endpoints can also name intermediate junctions.
- Hours are relative to the snapshot. A truck may enter a road at the end of a closure or finish crossing at its start. An optional travel time window sets the duration when a truck enters during that window. The entire crossing must still clear every closure.
- A truck may wait between road legs at the locations listed in `waiting_nodes`. Without this field, it can delay departure at the depot. Waiting time counts toward vehicle commitments and the round-trip duration. The JSON route shows arrival and departure at a waiting location as a gap between consecutive legs.
- Consumption contains hourly usage observations in litres. An optional confirmed arrival is an `[hour, litres]` pair for stock already on its way. `demand_percent` defaults to 100.

## Predictive Supply Chain Management for Remote Posts

### Industry context

Remote posts in Northeast India depend on regular deliveries of essential supplies such as food, drinking water, and hygiene items. Difficult terrain and limited road connectivity can leave a post dependent on a small number of access roads. Heavy monsoon rainfall, flooding, and landslides can interrupt those roads and lengthen delivery times. A disruption can last longer than the supplies a post has on hand.

Weather and flood bulletins provide regional warning, while field reports describe local stock and road conditions. These inputs arrive on different schedules. A coordinator may have a current rainfall warning alongside an older stock count and an unverified road report. A district warning can signal a risk to travel, while road-level access still needs confirmation. [India Meteorological Department warnings and forecasts](https://api.imd.gov.in/public/api_reference.html) · [Assam State Disaster Management Authority flood reports](https://asdma.assam.gov.in/information-services/detail/assam-flood-report)

### Detailed problem statement

Logistics coordinators must maintain essential supplies across dispersed posts while demand, travel times, and available transport change. A post may consume supplies faster than expected, a vehicle may become unavailable, or a previously usable road may close after a delivery has been scheduled. Several posts can need the same truck or draw from the same limited depot inventory. When connectivity is intermittent, field updates can arrive late, out of order, or incomplete.

The central decision is **which post needs which supplies, in what quantity, and by when**. That depends on the gap between when each post may run out and when its next feasible shipment can arrive. A post with 24 hours of supplies and no feasible delivery for two days may need earlier action than a post with 12 hours of supplies and a delivery due in six hours. When a disruption is forecast, the coordinator must decide whether to dispatch before access deteriorates or preserve stock and transport capacity for other needs. When access is already lost, the coordinator must identify which shortages can still be addressed and which require escalation.

Develop a predictive supply chain management platform that combines inventory and consumption information, confirmed inbound deliveries, transport availability, and changing environmental and access conditions. It should estimate remaining supply coverage, identify shortages that could occur before the next feasible delivery, and support allocation decisions across posts. It should show how recommendations change under delays, closures, or demand surges and make their assumptions and trade-offs visible to the coordinator.

### Conditions the problem must account for

- **Fluctuating demand.** A change in consumption can bring forward a stockout even when planned delivery times stay the same.
- **Changing access.** A weather warning, a verified road closure, and a verified reopening have different implications for a delivery plan.
- **Limited shared resources.** Depot stock, payload limits, vehicle availability, and trip duration constrain which requests can be served together.
- **Incomplete field information.** Late, missing, or conflicting reports affect confidence in both stock coverage and delivery feasibility.
- **Unavoidable shortages.** When supply or transport cannot cover all needs, the coordinator needs to know the affected post and item, the expected shortfall, and when it may begin.

### Expected outcome

A coordinator should be able to identify which essential supplies are at risk, compare dispatching early with waiting for routine service, and understand the consequences of either decision for other posts. The platform should update its assessment as new reports arrive, show the freshness and source of decision inputs, and identify any unresolved shortage for human review.

### Reference material

[CATHACK.pptx](CATHACK.pptx) is the team's prior equipment tracking and allocation presentation. It is included as a reference for related work.
