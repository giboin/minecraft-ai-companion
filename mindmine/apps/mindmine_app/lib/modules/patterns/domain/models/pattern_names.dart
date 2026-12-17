import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';

class PatternNames with EquatableMixin {
  const PatternNames({
    required this.items,
    required this.blocks,
    required this.looks,
    required this.many,
    required this.fields,
    required this.states,
    required this.enchantments,
  });

  static const empty = PatternNames(
    items: IListConst([]),
    blocks: ISetConst({}),
    looks: IMapConst({}),
    many: IListConst([]),
    fields: IMapConst({}),
    states: IMapConst({}),
    enchantments: IMapConst({}),
  );

  final IList<String> items;
  final ISet<String> blocks;
  final IMap<String, ItemLook> looks;
  final IList<ManyNameOption> many;
  final IMap<String, NameKind> fields;
  final IMap<String, IMap<String, IList<String>>> states;
  final IMap<String, IList<String>> enchantments;

  @override
  List<Object?> get props => [
    items,
    blocks,
    looks,
    many,
    fields,
    states,
    enchantments,
  ];
}
