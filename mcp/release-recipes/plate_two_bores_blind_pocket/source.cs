{
  "version": 2,
  "steps": [
    {
      "key": "plate",
      "id": "create_block",
      "args": {
        "x_mm": {
          "$param": "plate_x_mm"
        },
        "y_mm": {
          "$param": "plate_y_mm"
        },
        "z_mm": {
          "$param": "plate_z_mm"
        },
        "center_mm": {
          "$param": "plate_center_mm"
        }
      }
    },
    {
      "key": "first_bore_tool",
      "id": "create_cylinder",
      "args": {
        "axis": "Z",
        "diameter_mm": {
          "$param": "first_bore_diameter_mm"
        },
        "height_mm": {
          "$param": "bore_cutter_height_mm"
        },
        "center_mm": {
          "$param": "first_bore_center_mm"
        }
      }
    },
    {
      "key": "first_bore",
      "id": "boolean",
      "args": {
        "type": "Subtract",
        "target_ref": {
          "$step": "plate"
        },
        "tool_ref": {
          "$step": "first_bore_tool"
        }
      }
    },
    {
      "key": "second_bore_tool",
      "id": "create_cylinder",
      "args": {
        "axis": "Z",
        "diameter_mm": {
          "$param": "second_bore_diameter_mm"
        },
        "height_mm": {
          "$param": "bore_cutter_height_mm"
        },
        "center_mm": {
          "$param": "second_bore_center_mm"
        }
      }
    },
    {
      "key": "second_bore",
      "id": "boolean",
      "args": {
        "type": "Subtract",
        "target_ref": {
          "$step": "first_bore"
        },
        "tool_ref": {
          "$step": "second_bore_tool"
        }
      }
    },
    {
      "key": "pocket_tool",
      "id": "create_block",
      "args": {
        "x_mm": {
          "$param": "pocket_x_mm"
        },
        "y_mm": {
          "$param": "pocket_y_mm"
        },
        "z_mm": {
          "$param": "pocket_cutter_height_mm"
        },
        "center_mm": {
          "$param": "pocket_cutter_center_mm"
        }
      }
    },
    {
      "key": "final_plate",
      "id": "boolean",
      "args": {
        "type": "Subtract",
        "target_ref": {
          "$step": "second_bore"
        },
        "tool_ref": {
          "$step": "pocket_tool"
        }
      }
    }
  ],
  "inputSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "plate_x_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "plate_y_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "plate_z_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "plate_center_mm": {
        "type": "array",
        "minItems": 3,
        "maxItems": 3,
        "items": {
          "type": "number"
        }
      },
      "first_bore_diameter_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "second_bore_diameter_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "first_bore_center_mm": {
        "type": "array",
        "minItems": 3,
        "maxItems": 3,
        "items": {
          "type": "number"
        }
      },
      "second_bore_center_mm": {
        "type": "array",
        "minItems": 3,
        "maxItems": 3,
        "items": {
          "type": "number"
        }
      },
      "bore_cutter_height_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "pocket_x_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "pocket_y_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "pocket_cutter_height_mm": {
        "type": "number",
        "exclusiveMinimum": 0
      },
      "pocket_cutter_center_mm": {
        "type": "array",
        "minItems": 3,
        "maxItems": 3,
        "items": {
          "type": "number"
        }
      }
    },
    "required": [
      "plate_x_mm",
      "plate_y_mm",
      "plate_z_mm",
      "plate_center_mm",
      "first_bore_diameter_mm",
      "second_bore_diameter_mm",
      "first_bore_center_mm",
      "second_bore_center_mm",
      "bore_cutter_height_mm",
      "pocket_x_mm",
      "pocket_y_mm",
      "pocket_cutter_height_mm",
      "pocket_cutter_center_mm"
    ]
  }
}