import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/agents/view/agent_inventory/inventory_metrics.dart';

void main() {
  group('inventorySlotSize', () {
    test('stops at the largest slot size on a wide panel', () {
      expect(inventorySlotSize(width: 2000, isStacked: false), equals(48));
    });

    test('fits eleven columns and their gaps side by side', () {
      expect(inventorySlotSize(width: 510, isStacked: false), equals(40));
    });

    test('fits nine columns and their gaps when stacked', () {
      expect(inventorySlotSize(width: 318, isStacked: true), equals(30));
    });

    test('gives zero for a width with no room', () {
      expect(inventorySlotSize(width: 10, isStacked: true), equals(0));
      expect(inventorySlotSize(width: .infinity, isStacked: true), equals(0));
    });
  });

  group('isInventoryStacked', () {
    test('stacks the equipment on a narrow panel only', () {
      expect(isInventoryStacked(429), isTrue);
      expect(isInventoryStacked(430), isFalse);
    });
  });

  group('inventorySlotCount', () {
    test('gives the storage slots of the server', () {
      expect(inventorySlotCount(storageSlots: 36, itemCount: 2), equals(36));
    });

    test('gives one row when the storage size is not known', () {
      expect(inventorySlotCount(storageSlots: null, itemCount: 0), equals(9));
    });

    test('adds full rows for the items that do not fit', () {
      expect(inventorySlotCount(storageSlots: 36, itemCount: 37), equals(45));
    });
  });
}
