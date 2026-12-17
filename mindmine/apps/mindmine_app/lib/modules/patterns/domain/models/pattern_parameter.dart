import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/parameter_kind.dart';

sealed class PatternParameter with EquatableMixin {
  const PatternParameter({required this.name, required this.doc});

  final String name;
  final String doc;
}

class NumberParameter extends PatternParameter {
  const NumberParameter({
    required super.name,
    required super.doc,
    required this.defaultValue,
    required this.minimum,
    required this.maximum,
  });

  final int? defaultValue;
  final int minimum;
  final int maximum;

  @override
  List<Object?> get props => [name, doc, defaultValue, minimum, maximum];
}

class ChoiceParameter extends PatternParameter {
  const ChoiceParameter({
    required super.name,
    required super.doc,
    required this.defaultValue,
    required this.choices,
  });

  final String? defaultValue;
  final IList<String> choices;

  @override
  List<Object?> get props => [name, doc, defaultValue, choices];
}

class FlagParameter extends PatternParameter {
  const FlagParameter({
    required super.name,
    required super.doc,
    required this.defaultValue,
  });

  final bool? defaultValue;

  @override
  List<Object?> get props => [name, doc, defaultValue];
}

extension PatternParameterKind on PatternParameter {
  ParameterKind get kind => switch (this) {
    NumberParameter() => .number,
    ChoiceParameter() => .choice,
    FlagParameter() => .flag,
  };
}
