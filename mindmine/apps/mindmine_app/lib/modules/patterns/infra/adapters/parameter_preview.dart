import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

typedef ParameterRange = ({int minimum, int maximum});

ParameterRange? parameterRange(ParameterDocument parameter) =>
    switch ((parameter[minimumKey], parameter[maximumKey])) {
      (final int minimum, final int maximum) when maximum > minimum => (
        minimum: minimum,
        maximum: maximum,
      ),
      _ => null,
    };

IList<String> sizeParameters(IMap<String, ParameterDocument> parameters) => [
  for (final MapEntry(:key, :value) in parameters.entries)
    if (value.containsKey(minimumKey)) key,
].lock;

IMap<String, String> previewArgs(
  PatternDocument document,
  IMap<String, String> args,
) => {
  for (final name in parametersOf(document).keys)
    if (args[name]?.trim() case final value? when value.isNotEmpty) name: value,
}.lock;

PatternDocument withPreviewDefaults(
  PatternDocument document,
  IMap<String, String> args,
) {
  final values = previewArgs(document, args);

  return withParameters(
    document,
    parametersOf(document).map(
      (name, parameter) => MapEntry(name, switch (values[name]) {
        final value? => withParameterText(parameter, defaultKey, value),
        null => parameter,
      }),
    ),
  );
}
