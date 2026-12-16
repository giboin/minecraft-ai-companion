import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';

enum NameKind { item, block }

enum ManyKind { variants, tier, meals }

sealed class NameOption with EquatableMixin {
  const NameOption({required this.name});

  final String name;
}

class ParameterNameOption extends NameOption {
  const ParameterNameOption({required super.name, required this.choices});

  final String choices;

  @override
  List<Object?> get props => [name, choices];
}

class ManyNameOption extends NameOption {
  const ManyNameOption({
    required super.name,
    required this.kind,
    required this.items,
  });

  final ManyKind kind;
  final IList<String> items;

  @override
  List<Object?> get props => [name, kind, items];
}

class ItemLook with EquatableMixin {
  const ItemLook({
    required this.base,
    required this.overlay,
    required this.tint,
  });

  final String base;
  final String overlay;
  final Color tint;

  @override
  List<Object?> get props => [base, overlay, tint];
}

class ItemNameOption extends NameOption {
  const ItemNameOption({required super.name, this.look});

  final ItemLook? look;

  @override
  List<Object?> get props => [name, look];
}
