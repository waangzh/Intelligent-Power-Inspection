package com.powerinspection.sceneasset;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestOutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class PlyPreviewGenerator {
  private static final int MAX_HEADER_BYTES = 1024 * 1024;
  private static final int MAX_VERTEX_PROPERTIES = 4096;
  private static final int MAX_RECORD_BYTES = 1024 * 1024;
  private static final int MAX_ASCII_RECORD_BYTES = 1024 * 1024;
  private final long maxPreviewPoints;

  public PlyPreviewGenerator(@Value("${app.scene-assets.preview-max-points:300000}") long maxPreviewPoints) {
    this.maxPreviewPoints = Math.max(1, maxPreviewPoints);
  }

  public Preview generate(Path source, Path target) throws IOException {
    Definition definition = readDefinition(source);
    definition.recordBytes();
    long previewPoints = Math.min(definition.vertexCount, maxPreviewPoints);
    if (definition.vertexCount > 0 && previewPoints == 0) previewPoints = 1;
    Path temporary = target.resolveSibling(target.getFileName() + ".tmp");
    Files.deleteIfExists(temporary);
    try {
      MessageDigest digest = digest();
      try (OutputStream file = Files.newOutputStream(temporary);
          DigestOutputStream output = new DigestOutputStream(file, digest)) {
        writeHeader(output, definition, previewPoints);
        try (InputStream input = body(source, definition.bodyOffset)) {
          if (definition.binary) copyBinary(input, output, definition, previewPoints);
          else copyAscii(input, output, definition, previewPoints);
        }
      }
      try {
        Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
      } catch (java.nio.file.AtomicMoveNotSupportedException ex) {
        Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
      }
      return new Preview(previewPoints, Files.size(target), HexFormat.of().formatHex(digest.digest()));
    } catch (IOException | RuntimeException ex) {
      Files.deleteIfExists(temporary);
      throw ex;
    }
  }

  private void copyAscii(InputStream input, OutputStream output, Definition definition, long previewPoints)
      throws IOException {
    Selector selector = new Selector(definition.vertexCount, previewPoints);
    for (long index = 0; index < definition.vertexCount; index++) {
      String line = readAsciiRecord(input);
      if (line == null) throw invalid("PLY vertex 数据不完整");
      if (selector.accept(index)) output.write(encodeAsciiRecord(line, definition.properties));
    }
  }

  private String readAsciiRecord(InputStream input) throws IOException {
    ByteArrayOutputStream line = new ByteArrayOutputStream();
    while (true) {
      int value = input.read();
      if (value < 0) return line.size() == 0 ? null : line.toString(StandardCharsets.US_ASCII);
      if (value == '\n') return line.toString(StandardCharsets.US_ASCII);
      if (value != '\r') {
        if (line.size() >= MAX_ASCII_RECORD_BYTES) throw invalid("PLY vertex 记录过大");
        line.write(value);
      }
    }
  }

  private void copyBinary(InputStream input, OutputStream output, Definition definition, long previewPoints)
      throws IOException {
    int recordBytes = definition.recordBytes();
    byte[] record = new byte[recordBytes];
    Selector selector = new Selector(definition.vertexCount, previewPoints);
    for (long index = 0; index < definition.vertexCount; index++) {
      readFully(input, record);
      if (selector.accept(index)) output.write(record);
    }
  }

  private byte[] encodeAsciiRecord(String line, List<Property> properties) {
    String normalized = line.trim();
    if (normalized.isEmpty()) throw invalid("PLY vertex 记录为空");
    String[] values = normalized.split("\\s+");
    if (values.length != properties.size()) throw invalid("PLY vertex 属性数量不匹配");
    int bytes = properties.stream().mapToInt(Property::bytes).sum();
    ByteBuffer buffer = ByteBuffer.allocate(bytes).order(ByteOrder.LITTLE_ENDIAN);
    for (int i = 0; i < properties.size(); i++) putValue(buffer, properties.get(i).type, values[i]);
    return buffer.array();
  }

  private void putValue(ByteBuffer buffer, String type, String value) {
    try {
      switch (type) {
        case "char", "int8" -> buffer.put((byte) Long.parseLong(value));
        case "uchar", "uint8" -> buffer.put((byte) Long.parseLong(value));
        case "short", "int16" -> buffer.putShort((short) Long.parseLong(value));
        case "ushort", "uint16" -> buffer.putShort((short) Long.parseLong(value));
        case "int", "int32" -> buffer.putInt((int) Long.parseLong(value));
        case "uint", "uint32" -> buffer.putInt((int) Long.parseLong(value));
        case "float", "float32" -> buffer.putFloat(Float.parseFloat(value));
        case "double", "float64" -> buffer.putDouble(Double.parseDouble(value));
        default -> throw invalid("PLY vertex 使用了不支持的属性类型");
      }
    } catch (NumberFormatException ex) {
      throw invalid("PLY vertex 包含无效数值");
    }
  }

  private Definition readDefinition(Path source) throws IOException {
    try (InputStream input = Files.newInputStream(source)) {
      List<String> comments = new ArrayList<>();
      List<Property> vertexProperties = new ArrayList<>();
      String format = null;
      String currentElement = null;
      long vertexCount = -1;
      boolean vertexSeen = false;
      boolean vertexWasFirst = true;
      int lineNumber = 0;
      ByteArrayOutputStream line = new ByteArrayOutputStream();
      int total = 0;
      while (true) {
        int value = input.read();
        if (value < 0) throw invalid("PLY 缺少完整 header");
        if (++total > MAX_HEADER_BYTES) throw invalid("PLY header 超过安全限制");
        if (value != '\n') {
          if (value != '\r') line.write(value);
          continue;
        }
        String text = line.toString(StandardCharsets.US_ASCII).trim();
        line.reset();
        lineNumber++;
        if (lineNumber == 1 && !"ply".equals(text)) throw invalid("文件不是有效的 PLY");
        if (text.startsWith("format ")) format = text;
        if (text.startsWith("comment ") || text.startsWith("obj_info ")) comments.add(text);
        if (text.startsWith("element ")) {
          String[] parts = text.split("\\s+");
          if (parts.length != 3) throw invalid("PLY element header 无效");
          currentElement = parts[1];
          long count;
          try { count = Long.parseLong(parts[2]); } catch (NumberFormatException ex) { throw invalid("PLY element 数量无效"); }
          if (count < 0) throw invalid("PLY element 数量无效");
          if ("vertex".equals(currentElement)) {
            if (vertexSeen) throw invalid("PLY 重复定义 vertex");
            vertexSeen = true;
            vertexCount = count;
          } else if (!vertexSeen && count > 0) {
            vertexWasFirst = false;
          }
        } else if (text.startsWith("property ") && "vertex".equals(currentElement)) {
          String[] parts = text.split("\\s+");
          if (parts.length != 3 || "list".equals(parts[1])) throw invalid("PLY vertex 仅支持标量属性");
          if (vertexProperties.size() >= MAX_VERTEX_PROPERTIES) throw invalid("PLY vertex 属性过多");
          vertexProperties.add(new Property(parts[1].toLowerCase(Locale.ROOT), parts[2]));
        }
        if ("end_header".equals(text)) {
          if (!("format ascii 1.0".equals(format) || "format binary_little_endian 1.0".equals(format))) {
            throw invalid("PLY 仅支持 ASCII 或 binary little-endian 1.0");
          }
          if (!vertexSeen || vertexCount < 0 || !vertexWasFirst || vertexProperties.isEmpty()) {
            throw invalid("PLY 缺少可预览的 vertex 定义");
          }
          boolean coordinates = vertexProperties.stream().map(property -> property.name)
            .map(String::toLowerCase).anyMatch("x"::equals)
            && vertexProperties.stream().map(property -> property.name).map(String::toLowerCase).anyMatch("y"::equals)
            && vertexProperties.stream().map(property -> property.name).map(String::toLowerCase).anyMatch("z"::equals);
          if (!coordinates) throw invalid("PLY vertex 缺少 x/y/z 属性");
          return new Definition(total, vertexCount,
            "format binary_little_endian 1.0".equals(format), vertexProperties, comments);
        }
      }
    }
  }

  private void writeHeader(OutputStream output, Definition definition, long previewPoints) throws IOException {
    StringBuilder header = new StringBuilder("ply\nformat binary_little_endian 1.0\n");
    header.append("comment Generated by Power Inspection point-cloud preview\n");
    definition.comments.forEach(comment -> header.append(comment).append('\n'));
    header.append("element vertex ").append(previewPoints).append('\n');
    definition.properties.forEach(property -> header.append("property ").append(property.type).append(' ')
      .append(property.name).append('\n'));
    header.append("end_header\n");
    output.write(header.toString().getBytes(StandardCharsets.US_ASCII));
  }

  private InputStream body(Path source, long offset) throws IOException {
    InputStream input = new BufferedInputStream(Files.newInputStream(source), 64 * 1024);
    try { input.skipNBytes(offset); return input; }
    catch (IOException ex) { input.close(); throw ex; }
  }

  private void readFully(InputStream input, byte[] buffer) throws IOException {
    int offset = 0;
    while (offset < buffer.length) {
      int read = input.read(buffer, offset, buffer.length - offset);
      if (read < 0) throw invalid("PLY vertex 数据不完整");
      offset += read;
    }
  }

  private MessageDigest digest() {
    try { return MessageDigest.getInstance("SHA-256"); }
    catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
  }

  private IllegalArgumentException invalid(String message) { return new IllegalArgumentException(message); }

  public record Preview(long pointCount, long fileSize, String sha256) {}
  private record Property(String type, String name) {
    int bytes() {
      return switch (type) {
        case "char", "int8", "uchar", "uint8" -> 1;
        case "short", "int16", "ushort", "uint16" -> 2;
        case "int", "int32", "uint", "uint32", "float", "float32" -> 4;
        case "double", "float64" -> 8;
        default -> throw new IllegalArgumentException("PLY vertex 使用了不支持的属性类型");
      };
    }
  }
  private record Definition(long bodyOffset, long vertexCount, boolean binary, List<Property> properties,
      List<String> comments) {
    int recordBytes() {
      int bytes = properties.stream().mapToInt(Property::bytes).sum();
      if (bytes <= 0 || bytes > MAX_RECORD_BYTES) throw new IllegalArgumentException("PLY vertex 记录过大");
      return bytes;
    }
  }
  private static final class Selector {
    private final long target;
    private long next;
    private long selected;
    private long error;
    private final long step;
    private final long remainder;
    private final long denominator;
    Selector(long total, long target) {
      this.target = target;
      this.denominator = Math.max(1, target - 1);
      this.step = target <= 1 ? 0 : (total - 1) / denominator;
      this.remainder = target <= 1 ? 0 : (total - 1) % denominator;
    }
    boolean accept(long index) {
      if (selected >= target || index != next) return false;
      selected++;
      if (selected < target) {
        next += step;
        error += remainder;
        if (error >= denominator) { next++; error -= denominator; }
      }
      return true;
    }
  }
}
