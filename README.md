# compute50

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
