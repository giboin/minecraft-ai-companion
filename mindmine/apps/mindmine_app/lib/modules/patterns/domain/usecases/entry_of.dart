import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';

PatternEntry? entryOf(IList<PatternEntry> entries, PatternIdentity identity) =>
    entries.firstWhereOrNull((entry) => entry.identity == identity);

PatternIdentity savedIdentity(String name, String? agentName) => (
  name: name,
  owner: agentName == null ? .shared : .agent,
  agentName: agentName,
);
