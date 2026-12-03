;; Build with: wat2wasm tests/fixtures/avi-allocation-failure.wat -o tests/fixtures/avi-allocation-failure.wasm
(module
  (memory (export "memory") 1 1)
  (global $size (export "allocation_size") (mut i32) (i32.const 0))

  (func (export "_initialize")
    ;; Detect a copy to address zero after the allocator returns null.
    (i32.store (i32.const 0) (i32.const 0x12345678)))

  (func (export "preview_alloc") (param $length i32) (result i32)
    (global.set $size (local.get $length))
    ;; A failed grow returns -1. Return a null pointer only on that path.
    (if (i32.ne (memory.grow (i32.const 1)) (i32.const -1))
      (then unreachable))
    (i32.const 0))

  (func (export "preview_decode") (param i32 i32) (result i32)
    unreachable))
