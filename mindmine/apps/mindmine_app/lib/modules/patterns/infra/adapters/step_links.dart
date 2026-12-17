import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_parameter.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/parameter_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

const _parameterReference = '=';

typedef _Link = ({ParameterKind kind, IList<String>? choices});

String? parameterLinkOf(Object? value) => switch (value) {
  final String text when text.startsWith(_parameterReference) => text.substring(
    _parameterReference.length,
  ),
  _ => null,
};

String parameterLink(String name) => '$_parameterReference$name';

StepDocument withParameterLink(
  StepDocument step,
  StepFieldShape field,
  String parameter,
) => step.add(field.name, parameterLink(parameter));

IList<String> fieldLinks(PatternDocument document, StepFieldShape field) =>
    switch (field.kind) {
      .flag => _links(document, (kind: .flag, choices: null)),
      .integer || .number => _links(document, (kind: .number, choices: null)),
      .text => _links(document, (kind: .choice, choices: null)),
      .choice => _links(document, (kind: .choice, choices: field.choices)),
      .other => const IList.empty(),
    };

IList<String> argumentLinks(
  PatternDocument document,
  PatternParameter parameter,
) => _links(document, (
  kind: parameter.kind,
  choices: switch (parameter) {
    ChoiceParameter(:final choices) => choices,
    NumberParameter() || FlagParameter() => null,
  },
));

IList<String> _links(PatternDocument document, _Link link) => [
  for (final MapEntry(:key, :value) in parametersOf(document).entries)
    if (parameterKindOf(value) == link.kind &&
        switch (link.choices) {
          null => true,
          final choices => parameterChoices(value).every(choices.contains),
        })
      key,
].lock;
