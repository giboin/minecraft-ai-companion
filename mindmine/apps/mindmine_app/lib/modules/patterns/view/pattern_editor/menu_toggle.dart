import 'package:flutter/material.dart';

extension MenuToggle on MenuController {
  void toggle() => isOpen ? close() : open();
}
