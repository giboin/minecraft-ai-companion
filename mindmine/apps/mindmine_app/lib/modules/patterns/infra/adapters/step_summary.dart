import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_edits.dart';

const _summaryFields = 3;
const _summarySeparator = ' · ';

String stepSummary(StepDocument step) => step.entries
    .where(
      (entry) =>
          entry.key != stepTypeKey &&
          entry.key != stepOptionalKey &&
          !isHiddenInSummary(entry.key),
    )
    .map(
      (entry) => switch (entry.value) {
        final String text when text.isNotEmpty => text,
        final num number => '$number',
        _ => null,
      },
    )
    .nonNulls
    .take(_summaryFields)
    .join(_summarySeparator);
