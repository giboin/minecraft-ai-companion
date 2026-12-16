import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

class PatternStepField with EquatableMixin {
  const PatternStepField({required this.name, required this.value});

  final String name;
  final String value;

  @override
  List<Object?> get props => [name, value];
}

class PatternStep with EquatableMixin {
  const PatternStep({
    required this.type,
    required this.fields,
    required this.isOptional,
  });

  final String type;
  final IList<PatternStepField> fields;
  final bool isOptional;

  @override
  List<Object?> get props => [type, fields, isOptional];
}
