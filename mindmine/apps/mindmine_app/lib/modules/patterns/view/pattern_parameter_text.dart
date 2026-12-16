import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';

const noValueText = '—';

extension PatternParameterText on PatternParameter {
  String get defaultText =>
      '${switch (this) {
            NumberParameter(:final defaultValue) => defaultValue,
            ChoiceParameter(:final defaultValue) => defaultValue,
            FlagParameter(:final defaultValue) => defaultValue,
          } ?? noValueText}';

  String get assignmentText => '$name = $defaultText';
}
