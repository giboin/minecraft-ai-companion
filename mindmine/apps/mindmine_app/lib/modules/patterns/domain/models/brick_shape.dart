import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

enum BrickArgumentKind { place, name, number, text, word }

class BrickArgumentShape with EquatableMixin {
  const BrickArgumentShape({
    required this.name,
    required this.kind,
    required this.isOptional,
  });

  final String name;
  final BrickArgumentKind kind;
  final bool isOptional;

  @override
  List<Object?> get props => [name, kind, isOptional];
}

class BrickShape with EquatableMixin {
  const BrickShape({required this.name, required this.arguments});

  final String name;
  final IList<BrickArgumentShape> arguments;

  @override
  List<Object?> get props => [name, arguments];
}
