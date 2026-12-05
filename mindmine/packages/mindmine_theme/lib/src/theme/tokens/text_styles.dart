import 'package:flutter/widgets.dart';

class ThemeTextStyles {
  const ThemeTextStyles();

  TextStyle headline({Color? color}) =>
      TextStyle(fontSize: 30, height: 42 / 30, fontWeight: .w600, color: color);

  TextStyle title({Color? color}) =>
      TextStyle(fontSize: 20, height: 22 / 20, fontWeight: .w600, color: color);

  TextStyle subtitle({Color? color}) =>
      TextStyle(fontSize: 18, height: 20 / 18, fontWeight: .w600, color: color);

  TextStyle label({Color? color}) =>
      TextStyle(fontSize: 16, height: 20 / 16, fontWeight: .w600, color: color);

  TextStyle body({Color? color}) =>
      TextStyle(fontSize: 15, fontWeight: .w500, color: color);

  TextStyle hint({Color? color}) => TextStyle(
    fontSize: 15,
    fontWeight: .w500,
    fontStyle: .italic,
    color: color,
  );

  TextStyle bodyStrong({Color? color}) =>
      TextStyle(fontSize: 15, fontWeight: .w600, color: color);

  TextStyle caption({Color? color}) =>
      TextStyle(fontSize: 12, height: 15 / 12, fontWeight: .w700, color: color);
}
