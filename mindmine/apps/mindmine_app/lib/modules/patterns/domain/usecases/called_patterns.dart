import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_entry.dart';
import 'package:mindmine/modules/patterns/domain/usecases/pattern_versions.dart';

IList<String> callablePatterns(
  IList<PatternEntry> entries, {
  required String? agentName,
  required String caller,
}) => entries
    .where((entry) => entry.name != caller && isReadBy(entry, agentName))
    .map((entry) => entry.name)
    .toISet()
    .toIList()
    .sort();

IList<String> callersOf(IList<PatternEntry> entries, {required String name}) =>
    entries
        .where(
          (entry) => entry.steps.any(
            (step) =>
                step.type == 'do' &&
                step.fields.any(
                  (field) => field.name == 'pattern' && field.value == name,
                ),
          ),
        )
        .map((entry) => entry.name)
        .toISet()
        .toIList();
