# 2026-12-18: #90, a changed fee or launch shape reaches every pairing on Meteora

A config of the registry is offered for a new launch only while its address is the one its Quote Asset, options and Graduation Target derive today, so after a change to a fee or the launch shape the next launch of every pairing makes a new config and the old row stays.
Migration `0046` drops the registry's unique key: a deploy applies it before the API, as ever.
Found by the test on the way: the Indexer worked an old config's curve out from today's launch shape, so a changed shape would have stored the trades of every earlier coin at wrong prices; it reads the config's own account now.
A draft on a config no longer offered is refused on a retry.
Nothing was on a live chain, so nothing was migrated.
