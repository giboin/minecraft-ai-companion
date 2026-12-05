import 'package:adaptive_test/adaptive_test.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

final defaultDeviceConfigs = {desktop};

Future<void> testExecutable(AsyncCallback testMain) async {
  TestWidgetsFlutterBinding.ensureInitialized();
  AdaptiveTestConfiguration.instance.setDeviceVariants(defaultDeviceConfigs);
  _setGoldenComparatorWithThreshold();
  await loadFonts();
  await testMain();
}

void _setGoldenComparatorWithThreshold([double goldenTestsThresholdRatio = 0]) {
  const valueFromEnvironment = String.fromEnvironment(
    'GOLDEN_COMPARATOR_THRESHOLD',
  );

  final goldenTestsThreshold =
      (double.tryParse(valueFromEnvironment) ?? goldenTestsThresholdRatio) /
      100;
  setupFileComparatorWithThreshold(goldenTestsThreshold);
}
