import 'dart:math';

const inventoryColumnCount = 9;
const inventorySlotGap = 6.0;
const inventoryGroupGap = 16.0;
const _maximumSlotSize = 48.0;
const _stackedLayoutMaximumWidth = 430.0;
const _equipmentColumnCount = 2;

bool isInventoryStacked(double width) => width < _stackedLayoutMaximumWidth;

double inventorySlotSize({required double width, required bool isStacked}) {
  final columnCount = isStacked
      ? inventoryColumnCount
      : inventoryColumnCount + _equipmentColumnCount;
  final gapsWidth =
      (columnCount - 1) * inventorySlotGap +
      (isStacked ? 0 : inventoryGroupGap - inventorySlotGap);
  final slotSize = (width - gapsWidth) / columnCount;

  return slotSize.isFinite ? slotSize.clamp(0, _maximumSlotSize) : 0;
}

int inventorySlotCount({required int? storageSlots, required int itemCount}) {
  final neededSlots = max(max(storageSlots ?? 0, itemCount), 1);

  return (neededSlots / inventoryColumnCount).ceil() * inventoryColumnCount;
}
