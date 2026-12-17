import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:mindmine/modules/patterns/domain/models/name_option.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_names.dart';

const _nameKey = 'name';
const _itemsKey = 'items';

const _manyKindsByKey = IMapConst<String, ManyKind>({
  'variants': .variants,
  'tier': .tier,
  'meals': .meals,
});

const _kindsByKey = IMapConst<String, NameKind>({
  'item': .item,
  'block': .block,
});

PatternNames adaptPatternNames(Object? response) => switch (response) {
  {
    'names':
        {
          _itemsKey: final List<Object?> items,
          'overlay': final String overlay,
          'many': final List<Object?> many,
          'fields': final Map<String, Object?> fields,
        } &&
        final Map<String, Object?> names,
  } =>
    PatternNames(
      items: items.map(_itemName).nonNulls.toIList(),
      blocks: items
          .where(
            (item) => switch (item) {
              {'block': true} => true,
              _ => false,
            },
          )
          .map(_itemName)
          .nonNulls
          .toISet(),
      looks: {
        for (final item in items)
          if (item case {
            _nameKey: final String name,
            'look': {'bottle': final String base, 'tint': final String tint},
          })
            if (_colorOf(tint) case final color?)
              name: ItemLook(base: base, overlay: overlay, tint: color),
      }.lock,
      many: many.map(_adaptMany).nonNulls.toIList(),
      fields: {
        for (final MapEntry(:key, :value) in fields.entries)
          if (value case final String kindKey) key: ?_kindsByKey[kindKey],
      }.lock,
      states: {
        for (final MapEntry(:key, :value) in _mapOf(names['states']).entries)
          key: {
            for (final MapEntry(key: state, value: values) in _mapOf(
              value,
            ).entries)
              state: _stringsOf(values),
          }.lock,
      }.lock,
      enchantments: {
        for (final MapEntry(:key, :value) in _mapOf(
          names['enchantable'],
        ).entries)
          key: _stringsOf(value),
      }.lock,
    ),
  _ => .empty,
};

Map<String, Object?> _mapOf(Object? json) => switch (json) {
  final Map<String, Object?> map => map,
  _ => const {},
};

IList<String> _stringsOf(Object? json) => switch (json) {
  final List<Object?> list => list.whereType<String>().toIList(),
  _ => const IList.empty(),
};

String? _itemName(Object? json) => switch (json) {
  {_nameKey: final String name} => name,
  _ => null,
};

ManyNameOption? _adaptMany(Object? json) => switch (json) {
  {
    _nameKey: final String name,
    'kind': final String kind,
    _itemsKey: final List<Object?> items,
  } =>
    ManyNameOption(
      name: name,
      kind: _manyKindsByKey[kind] ?? .variants,
      items: items.whereType<String>().toIList(),
    ),
  _ => null,
};

const _hexMark = '#';
const _noText = '';
const _hexRadix = 16;
const _opaque = 0xFF000000;

Color? _colorOf(String hex) => switch (int.tryParse(
  hex.replaceFirst(_hexMark, _noText),
  radix: _hexRadix,
)) {
  final rgb? => Color(_opaque | rgb),
  null => null,
};
