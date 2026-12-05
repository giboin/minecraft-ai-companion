import 'package:equatable/equatable.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';

class AgentState with EquatableMixin {
  const AgentState({
    required this.health,
    required this.maxHealth,
    required this.hunger,
    required this.maxHunger,
    required this.position,
    required this.biome,
    required this.gameMode,
    required this.activity,
    required this.inventory,
  });

  final int? health;
  final int? maxHealth;
  final int? hunger;
  final int? maxHunger;
  final AgentPosition? position;
  final String? biome;
  final String? gameMode;
  final AgentActivity? activity;
  final AgentInventory? inventory;

  @override
  List<Object?> get props => [
    health,
    maxHealth,
    hunger,
    maxHunger,
    position,
    biome,
    gameMode,
    activity,
    inventory,
  ];
}

class AgentPosition with EquatableMixin {
  const AgentPosition({
    required this.xCoordinate,
    required this.yCoordinate,
    required this.zCoordinate,
  });

  final num xCoordinate;
  final num yCoordinate;
  final num zCoordinate;

  @override
  List<Object?> get props => [xCoordinate, yCoordinate, zCoordinate];
}

enum AgentActivityKind { idle, acting, other }

class AgentActivity with EquatableMixin {
  const AgentActivity({required this.label, required this.kind});

  final String? label;
  final AgentActivityKind kind;

  @override
  List<Object?> get props => [label, kind];
}

class AgentInventory with EquatableMixin {
  const AgentInventory({
    required this.itemCounts,
    required this.usedSlots,
    required this.totalSlots,
    required this.storageSlots,
    required this.equipment,
  });

  final IMap<String, int> itemCounts;
  final int usedSlots;
  final int totalSlots;
  final int? storageSlots;
  final AgentEquipment equipment;

  @override
  List<Object?> get props => [
    itemCounts,
    usedSlots,
    totalSlots,
    storageSlots,
    equipment,
  ];
}

class AgentEquipment with EquatableMixin {
  const AgentEquipment({
    required this.helmet,
    required this.chestplate,
    required this.leggings,
    required this.boots,
    required this.mainHand,
    required this.offHand,
  });

  final String? helmet;
  final String? chestplate;
  final String? leggings;
  final String? boots;
  final String? mainHand;
  final String? offHand;

  @override
  List<Object?> get props => [
    helmet,
    chestplate,
    leggings,
    boots,
    mainHand,
    offHand,
  ];
}
