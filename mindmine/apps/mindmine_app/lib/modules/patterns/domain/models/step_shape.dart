import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

enum StepFieldKind { text, integer, number, flag, choice, other }

class StepFieldShape with EquatableMixin {
  const StepFieldShape({
    required this.name,
    required this.kind,
    required this.choices,
    required this.isNullable,
    required this.isRequired,
  });

  final String name;
  final StepFieldKind kind;
  final IList<String> choices;
  final bool isNullable;
  final bool isRequired;

  @override
  List<Object?> get props => [name, kind, choices, isNullable, isRequired];
}

class StepShape with EquatableMixin {
  const StepShape({required this.type, required this.fields});

  final String type;
  final IList<StepFieldShape> fields;

  @override
  List<Object?> get props => [type, fields];
}
