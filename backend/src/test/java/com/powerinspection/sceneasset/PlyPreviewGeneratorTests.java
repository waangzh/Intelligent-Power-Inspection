package com.powerinspection.sceneasset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PlyPreviewGeneratorTests {
  @TempDir Path temporaryDirectory;

  @Test
  void downsamplesBinaryLittleEndianAndKeepsFirstAndLastPoints() throws Exception {
    Path source = temporaryDirectory.resolve("source.ply");
    Path preview = temporaryDirectory.resolve("preview.ply");
    byte[] header = ("ply\nformat binary_little_endian 1.0\nelement vertex 4\n"
      + "property float x\nproperty float y\nproperty float z\nend_header\n")
      .getBytes(StandardCharsets.US_ASCII);
    ByteBuffer body = ByteBuffer.allocate(4 * 12).order(ByteOrder.LITTLE_ENDIAN);
    for (int value = 0; value < 4; value++) body.putFloat(value).putFloat(value + 10).putFloat(value + 20);
    Files.write(source, ByteBuffer.allocate(header.length + body.array().length).put(header).put(body.array()).array());

    PlyPreviewGenerator.Preview result = new PlyPreviewGenerator(2).generate(source, preview);
    byte[] output = Files.readAllBytes(preview);
    int bodyOffset = indexAfter(output, "end_header\n".getBytes(StandardCharsets.US_ASCII));
    ByteBuffer points = ByteBuffer.wrap(output, bodyOffset, output.length - bodyOffset).order(ByteOrder.LITTLE_ENDIAN);

    assertEquals(2, result.pointCount());
    assertEquals(0.0f, points.getFloat());
    points.position(points.position() + 8);
    assertEquals(3.0f, points.getFloat());
    assertTrue(new String(output, 0, bodyOffset, StandardCharsets.US_ASCII).contains("element vertex 2"));
  }

  private int indexAfter(byte[] source, byte[] marker) {
    outer: for (int index = 0; index <= source.length - marker.length; index++) {
      for (int offset = 0; offset < marker.length; offset++) {
        if (source[index + offset] != marker[offset]) continue outer;
      }
      return index + marker.length;
    }
    throw new AssertionError("marker not found");
  }
}
